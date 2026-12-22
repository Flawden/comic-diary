import 'server-only';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Readable, addAbortSignal } from 'node:stream';
import { StorageError, validKey } from './contracts';
import type { S3Transport, S3ObjectIdentity } from './s3-provider';

type Environment = 'production' | 'staging' | 'test';
export type S3TransportConfig = Readonly<{
  enabled: boolean; environment: Environment; endpoint: string; region: string;
  bucket: string; accessKeyId: string; secretAccessKey: string; forcePathStyle?: boolean;
}>;
/** Explicit server configuration, no automatic environment selection or AWS credential discovery. */
export class S3SdkTransport implements S3Transport {
  readonly #client: S3Client;
  readonly #bucket: string;
  readonly #environment: Environment;
  constructor(config: S3TransportConfig) {
    let url: URL;
    try { url = new URL(config.endpoint); } catch { throw new StorageError('invalid'); }
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (config.enabled !== true || !['production', 'staging', 'test'].includes(config.environment) ||
        (url.protocol !== 'https:' && !(config.environment === 'test' && loopback && url.protocol === 'http:')) ||
        url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
        !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(config.bucket) || !config.bucket.endsWith('-' + config.environment) ||
        !/^[a-zA-Z0-9-]{1,64}$/.test(config.region) || !config.accessKeyId?.trim() || !config.secretAccessKey?.trim())
      throw new StorageError('invalid');
    this.#bucket = config.bucket;
    this.#environment = config.environment;
    this.#client = new S3Client({ endpoint: url.origin, region: config.region,
      forcePathStyle: config.forcePathStyle ?? true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' });
  }
  #key(key: string): string { validKey(key); return `${this.#environment}/${key}`; }
  async put(input: Parameters<S3Transport['put']>[0], signal: AbortSignal) {
    try {
      const result = await this.#client.send(new PutObjectCommand({ Bucket: this.#bucket, Key: this.#key(input.key),
        Body: input.bytes, ContentLength: input.bytes.length, ContentType: input.contentType,
        Metadata: { sha256: input.sha256 } }), { abortSignal: signal });
      return { versionId: result.VersionId };
    } catch { throw new StorageError('unavailable'); }
  }
  async get(input: S3ObjectIdentity, signal: AbortSignal) {
    try {
      const response = await this.#client.send(new GetObjectCommand({ Bucket: this.#bucket,
        Key: this.#key(input.key), VersionId: input.versionId }), { abortSignal: signal });
      if (!(response.Body instanceof Readable)) throw new StorageError('integrity');
      const body = addAbortSignal(signal, response.Body);
      return { versionId: response.VersionId, contentType: response.ContentType, contentLength: response.ContentLength,
        sha256: response.Metadata?.sha256, body: body as AsyncIterable<Uint8Array>, close: () => body.destroy() };
    } catch (error) {
      if (error instanceof StorageError) throw error;
      const name = (error as { name?: string })?.name;
      if (name === 'NoSuchKey' || name === 'NoSuchVersion' || name === 'NotFound') throw new StorageError('not_found');
      throw new StorageError('unavailable');
    }
  }
  async signGet(input: Parameters<S3Transport['signGet']>[0], expiresInSeconds: number) {
    try {
      return await getSignedUrl(this.#client, new GetObjectCommand({ Bucket: this.#bucket, Key: this.#key(input.key),
        VersionId: input.versionId, ResponseContentType: input.contentType,
        ResponseCacheControl: 'private, max-age=60', ResponseContentDisposition: 'inline' }), { expiresIn: expiresInSeconds });
    } catch { throw new StorageError('unavailable'); }
  }
  close(): void { this.#client.destroy(); }
}
