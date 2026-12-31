import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import sharp from "sharp";
import { Readable } from "node:stream";

export const PAGE_LIMITS = { bytes: 12 * 1024 ** 2, count: 2000, workBytes: 2 * 1024 ** 3,
  pixels: 40_000_000, uploadSeconds: 300, readSeconds: 120 } as const;
type Environment = "production" | "staging" | "test";
type Mime = "image/jpeg" | "image/png" | "image/webp";
export type StorageConfig = { enabled: boolean; environment: Environment; endpoint: string;
  region: string; bucket: string; accessKeyId: string; secretAccessKey: string; forcePathStyle?: boolean };
export type PageUpload = { key: string; bytes: number; sha256: string; contentType: Mime };
export type VerifiedPage = PageUpload & { environment: Environment; versionId: string; width: number; height: number };
const mimes: Record<string, Mime> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
function fail(): never { throw new Error("STORAGE_REQUEST_REJECTED"); }

export function validatePageBatch(files: { bytes: number; contentType: string; sha256: string }[]) {
  if (!files.length || files.length > PAGE_LIMITS.count) fail();
  let total = 0;
  for (const f of files) {
    if (!Number.isSafeInteger(f.bytes) || f.bytes < 1 || f.bytes > PAGE_LIMITS.bytes ||
      !Object.values(mimes).includes(f.contentType as Mime) || !/^[a-f0-9]{64}$/.test(f.sha256)) fail();
    total += f.bytes;
  }
  if (total > PAGE_LIMITS.workBytes) fail();
}

/** Local prototype only: not wired into routes, reader, DB, env files or runtime. */
export class S3PageStorage {
  readonly #client: S3Client;
  readonly #config: StorageConfig;
  constructor(config: StorageConfig) {
    const url = new URL(config.endpoint);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (!config.enabled || !["production", "staging", "test"].includes(config.environment) ||
        (url.protocol !== "https:" && !(config.environment === "test" && loopback && url.protocol === "http:")) ||
        url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
        !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.bucket) ||
        !config.bucket.endsWith("-" + config.environment) || !config.region ||
        !config.accessKeyId || !config.secretAccessKey) fail();
    this.#config = { ...config };
    this.#client = new S3Client({ endpoint: url.origin, region: config.region,
      forcePathStyle: config.forcePathStyle ?? true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      maxAttempts: 2, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
  }
  #key(key: string) {
    if (!new RegExp(`^${this.#config.environment}/works/[1-9][0-9]*/[a-f0-9-]{36}/[1-9][0-9]*\\.(jpeg|png|webp)$`).test(key)) fail();
  }
  async prepareUpload(workId: number, page: number, file: Omit<PageUpload, "key">) {
    validatePageBatch([file]);
    if (!Number.isSafeInteger(workId) || workId < 1 || !Number.isInteger(page) || page < 1 || page > PAGE_LIMITS.count) fail();
    const extension = Object.entries(mimes).find(([,mime]) => mime === file.contentType)![0];
    const key = `${this.#config.environment}/works/${workId}/${randomUUID()}/${page}.${extension}`;
    try {
      // Size and SHA metadata are signed. MIME is checked from actual bytes on finalize,
      // rather than relying on a filename or provider-specific Content-Type signing.
      const url = await getSignedUrl(this.#client, new PutObjectCommand({ Bucket: this.#config.bucket,
        Key: key, ContentLength: file.bytes, Metadata: { sha256: file.sha256 } }),
        { expiresIn: PAGE_LIMITS.uploadSeconds, signableHeaders: new Set(["content-length"]),
          unhoistableHeaders: new Set(["x-amz-meta-sha256"]) });
      return { upload: { key, ...file }, url,
        headers: { "content-type": file.contentType, "x-amz-meta-sha256": file.sha256 },
        expiresIn: PAGE_LIMITS.uploadSeconds };
    } catch { throw new Error("STORAGE_SIGNING_UNAVAILABLE"); }
  }
  async verify(upload: PageUpload): Promise<VerifiedPage> {
    this.#key(upload.key); validatePageBatch([upload]);
    try {
      const signal = AbortSignal.timeout(20_000);
      const head = await this.#client.send(new HeadObjectCommand({ Bucket: this.#config.bucket, Key: upload.key }), { abortSignal: signal });
      // Version identity closes the race with a still-valid/replayed PUT URL.
      if (!head.VersionId || head.VersionId === "null" || head.ContentLength !== upload.bytes ||
          head.Metadata?.sha256 !== upload.sha256) fail();
      const response = await this.#client.send(new GetObjectCommand({ Bucket: this.#config.bucket,
        Key: upload.key, VersionId: head.VersionId }), { abortSignal: signal });
      if (!(response.Body instanceof Readable)) fail();
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > upload.bytes || size > PAGE_LIMITS.bytes) { response.Body.destroy(); fail(); }
        chunks.push(Buffer.from(chunk));
      }
      const bytes = Buffer.concat(chunks);
      if (size !== upload.bytes || createHash("sha256").update(bytes).digest("hex") !== upload.sha256) fail();
      const decoder = sharp(bytes, { limitInputPixels: PAGE_LIMITS.pixels, failOn: "warning", animated: true }).timeout({ seconds: 10 });
      const meta = await decoder.metadata();
      if (!meta.format || mimes[meta.format] !== upload.contentType || !meta.width || !meta.height ||
          (meta.pages ?? 1) !== 1 || meta.width * meta.height > PAGE_LIMITS.pixels) fail();
      // Force decoding, not just header recognition; never write a large image on VPS.
      await decoder.stats();
      return { ...upload, environment: this.#config.environment, versionId: head.VersionId,
        width: meta.width, height: meta.height };
    } catch { throw new Error("STORAGE_VERIFICATION_FAILED"); }
  }
  async readUrl(page: VerifiedPage) {
    this.#key(page.key);
    if (page.environment !== this.#config.environment || !page.versionId || page.versionId === "null") fail();
    try {
      return await getSignedUrl(this.#client, new GetObjectCommand({ Bucket: this.#config.bucket,
        Key: page.key, VersionId: page.versionId, ResponseContentType: page.contentType,
        ResponseCacheControl: "private, max-age=60", ResponseContentDisposition: "inline" }),
        { expiresIn: PAGE_LIMITS.readSeconds });
    } catch { throw new Error("STORAGE_SIGNING_UNAVAILABLE"); }
  }
  close() { this.#client.destroy(); }
}
