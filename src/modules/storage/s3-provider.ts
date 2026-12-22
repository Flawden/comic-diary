import { StorageError, snapshotWrite, validStorageId, validateRef, verifyBytes, type ObjectRef, type ObjectWrite, type SignedReadProvider } from './contracts';

// Narrow transport boundary: the core contract is tested without network or credentials.
export type S3ObjectIdentity = Readonly<{ key: string; versionId: string }>;
export interface S3Transport {
  put(input: Readonly<{ key: string; bytes: Buffer; contentType: string; sha256: string }>, signal: AbortSignal): Promise<{ versionId?: string }>;
  get(input: S3ObjectIdentity, signal: AbortSignal): Promise<{
    versionId?: string; contentType?: string; contentLength?: number; sha256?: string;
    body: AsyncIterable<Uint8Array>; close(): void;
  }>;
  signGet(input: S3ObjectIdentity & { contentType: string }, expiresInSeconds: number): Promise<string>;
}
const TIMEOUT_MS = 20_000;
const READ_TTL = 120;
function safeError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  // SDK exceptions can contain signed URLs or other sensitive request information.
  return new StorageError('unavailable');
}

/** Private, version-pinned S3 implementation. No route or runtime config selects it yet. */
export class S3StorageProvider implements SignedReadProvider {
  constructor(readonly id: string, private readonly transport: S3Transport) { validStorageId(id); }
  async put(input: ObjectWrite): Promise<ObjectRef> {
    // Snapshot synchronously before any await. Version is assigned by the object store.
    const item = snapshotWrite(this.id, input, 'pending');
    try {
      const response = await this.transport.put({ key: item.ref.key, bytes: item.bytes,
        contentType: item.ref.contentType, sha256: item.ref.sha256 }, AbortSignal.timeout(TIMEOUT_MS));
      if (!response.versionId) throw new StorageError('integrity');
      const ref = Object.freeze({ ...item.ref, versionId: response.versionId });
      try { validateRef(ref, this.id); } catch { throw new StorageError('integrity'); }
      // Versioned read-back proves the actual bytes, not ETag or metadata alone.
      await this.read(ref);
      return ref;
    } catch (error) { throw safeError(error); }
  }
  async read(ref: ObjectRef): Promise<Uint8Array> {
    validateRef(ref, this.id);
    // Prevent caller mutation while a network request is outstanding.
    const expected = { ...ref };
    let response: Awaited<ReturnType<S3Transport['get']>> | undefined;
    try {
      response = await this.transport.get({ key: expected.key, versionId: expected.versionId }, AbortSignal.timeout(TIMEOUT_MS));
      if (response.versionId !== expected.versionId || response.contentType !== expected.contentType ||
          response.contentLength !== expected.bytes || response.sha256 !== expected.sha256) throw new StorageError('integrity');
      const data = Buffer.alloc(expected.bytes);
      let offset = 0;
      for await (const chunk of response.body) {
        if (!(chunk instanceof Uint8Array) || chunk.byteLength > data.length - offset) throw new StorageError('integrity');
        data.set(chunk, offset); offset += chunk.byteLength;
      }
      if (offset !== data.length) throw new StorageError('integrity');
      verifyBytes(expected, data);
      return data;
    } catch (error) { throw safeError(error); }
    finally { response?.close(); }
  }
  async signRead(ref: ObjectRef): Promise<Readonly<{ url: string; expiresInSeconds: number }>> {
    validateRef(ref, this.id);
    try {
      const url = await this.transport.signGet({ key: ref.key, versionId: ref.versionId, contentType: ref.contentType }, READ_TTL);
      return Object.freeze({ url, expiresInSeconds: READ_TTL });
    } catch (error) { throw safeError(error); }
  }
}
