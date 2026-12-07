import { randomUUID } from 'node:crypto';
import { StorageError, snapshotWrite, validateRef, verifyBytes, type MediaMime, type ObjectRef, type ObjectWrite, type StorageProvider } from '../storage/contracts';
import { StorageRegistry } from '../storage/registry';

// Compatibility bridge for the existing disposable PostgreSQL table. The
// caller owns the authorized transaction and the localAdapter isolation gate.
// This adapter is never selected for staging, production or an S3 endpoint.
export const LOCAL_READER_STORAGE = 'reader-local-test-db';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export interface LocalReaderAssetTable {
  insert(version: string, bytes: Buffer): Promise<void>;
  read(version: string, expectedBytes: number): Promise<Buffer | undefined>;
}
function validateLegacyIdentity(ref: ObjectRef) {
  validateRef(ref, LOCAL_READER_STORAGE);
  if (!uuid.test(ref.key) || !uuid.test(ref.versionId)) throw new StorageError('invalid');
}
export class LocalReaderAssetProvider implements StorageProvider {
  readonly id = LOCAL_READER_STORAGE;
  constructor(private readonly table: LocalReaderAssetTable) {}
  async put(input: ObjectWrite): Promise<ObjectRef> {
    const { ref, bytes } = snapshotWrite(this.id, input, randomUUID());
    validateLegacyIdentity(ref);
    await this.table.insert(ref.versionId, bytes);
    await this.read(ref);
    return ref;
  }
  async read(ref: ObjectRef): Promise<Uint8Array> {
    validateLegacyIdentity(ref);
    const expected = { ...ref };
    const bytes = await this.table.read(expected.versionId, expected.bytes);
    if (!bytes) throw new StorageError('not_found');
    verifyBytes(expected, bytes);
    return Buffer.from(bytes);
  }
}
// Mapping uses asset_key, NOT the current page ID: clones share immutable bytes.
export type ReaderAssetRow = { storage_id?: unknown; asset_key: unknown; version_id: unknown; sha256: unknown; bytes: unknown; mime: unknown };
export const READER_OBJECT_PREFIX = 'reader-objects/';
export function requireLegacyPage(row: { storage_id?: unknown; asset_key?: unknown }): void {
  if (row.storage_id != null || (typeof row.asset_key === 'string' && row.asset_key.startsWith(READER_OBJECT_PREFIX))) throw new StorageError('invalid');
}
export function providerPageRef(row: ReaderAssetRow): ObjectRef {
  if (typeof row.storage_id !== 'string' || row.storage_id === LOCAL_READER_STORAGE || typeof row.asset_key !== 'string' || !row.asset_key.startsWith(READER_OBJECT_PREFIX) || typeof row.version_id !== 'string' || typeof row.sha256 !== 'string' || typeof row.bytes !== 'number' || typeof row.mime !== 'string') throw new StorageError('invalid');
  const ref = Object.freeze({ storageId: row.storage_id, key: row.asset_key, versionId: row.version_id, sha256: row.sha256, bytes: row.bytes, contentType: row.mime as MediaMime });
  validateRef(ref, ref.storageId);
  return ref;
}
export function localPageRef(row: ReaderAssetRow): ObjectRef {
  requireLegacyPage(row);
  if (typeof row.asset_key !== 'string' || typeof row.version_id !== 'string' || typeof row.sha256 !== 'string' || typeof row.bytes !== 'number' || typeof row.mime !== 'string') throw new StorageError('invalid');
  const ref = Object.freeze({ storageId: LOCAL_READER_STORAGE, key: row.asset_key, versionId: row.version_id, sha256: row.sha256, bytes: row.bytes, contentType: row.mime as MediaMime });
  validateLegacyIdentity(ref);
  return ref;
}
export function createLocalReaderStorage(table: LocalReaderAssetTable) {
  const provider = new LocalReaderAssetProvider(table);
  return new StorageRegistry([provider]);
}
export async function putReaderPage(registry: StorageRegistry, storageId: string, key: string, bytes: Uint8Array, mime: string): Promise<ObjectRef> {
  if (!['image/jpeg','image/png','image/webp'].includes(mime)) throw new StorageError('invalid');
  const ref = await registry.get(storageId).put({ key, bytes, contentType: mime as MediaMime });
  validateRef(ref, storageId);
  if (ref.key !== key || ref.contentType !== mime) throw new StorageError('integrity');
  verifyBytes(ref, bytes);
  return ref;
}
export async function readReaderPage(registry: StorageRegistry, ref: ObjectRef) {
  return { bytes: Buffer.from(await registry.read(ref)), mime: ref.contentType };
}
