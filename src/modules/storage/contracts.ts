import { createHash } from 'node:crypto';

// Storage is not an authorization or image-decoding boundary. Callers must
// authorize each operation and normalize/validate image contents before writing.
export const MAX_MEDIA_OBJECT_BYTES = 12 * 1024 * 1024;
export type MediaMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type StorageErrorCode = 'invalid' | 'not_found' | 'integrity' | 'quota' | 'unavailable' | 'unknown_storage';
export class StorageError extends Error {
  constructor(readonly code: StorageErrorCode) {
    super(`STORAGE_${code.toUpperCase()}`);
    this.name = 'StorageError';
  }
}
export type ObjectRef = Readonly<{
  storageId: string; key: string; versionId: string; sha256: string;
  bytes: number; contentType: MediaMime;
}>;
export type ObjectWrite = Readonly<{ key: string; contentType: MediaMime; bytes: Uint8Array }>;

/** Each write produces an immutable version. A read must never fall back to latest. */
export interface StorageProvider {
  readonly id: string;
  put(input: ObjectWrite): Promise<ObjectRef>;
  read(ref: ObjectRef): Promise<Uint8Array>;
}
/** Optional capability. Application must authorize access before issuing a grant. */
export interface SignedReadProvider extends StorageProvider {
  signRead(ref: ObjectRef): Promise<Readonly<{ url: string; expiresInSeconds: number }>>;
}
export function validStorageId(id: string): void {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(id)) throw new StorageError('invalid');
}
export function validKey(key: string): void {
  if (typeof key !== 'string' || key.length > 512 || !key || key.split('/').some(s => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s)))
    throw new StorageError('invalid');
}
function validMime(mime: string): void {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) throw new StorageError('invalid');
}
export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
export function validateRef(ref: ObjectRef, id: string): void {
  validStorageId(id); validStorageId(ref.storageId); validKey(ref.key); validMime(ref.contentType);
  // S3 VersionId is opaque; do not constrain it to UUIDs or hashes.
  if (ref.storageId !== id || typeof ref.versionId !== 'string' || !ref.versionId || ref.versionId === 'null' || ref.versionId.length > 2048 || /[\x00-\x1f\x7f]/.test(ref.versionId) ||
      !/^[a-f0-9]{64}$/.test(ref.sha256) || !Number.isSafeInteger(ref.bytes) || ref.bytes < 1 || ref.bytes > MAX_MEDIA_OBJECT_BYTES)
    throw new StorageError('invalid');
}
export function snapshotWrite(id: string, input: ObjectWrite, versionId: string): {ref: ObjectRef; bytes: Buffer} {
  validStorageId(id); validKey(input.key); validMime(input.contentType);
  if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength < 1 || input.bytes.byteLength > MAX_MEDIA_OBJECT_BYTES) throw new StorageError('invalid');
  const bytes = Buffer.from(input.bytes);
  const ref = Object.freeze({ storageId: id, key: input.key, versionId, sha256: sha256(bytes), bytes: bytes.length, contentType: input.contentType });
  validateRef(ref, id);
  return { ref, bytes };
}
export function verifyBytes(ref: ObjectRef, bytes: Uint8Array): void {
  if (bytes.byteLength !== ref.bytes || sha256(bytes) !== ref.sha256) throw new StorageError('integrity');
}
