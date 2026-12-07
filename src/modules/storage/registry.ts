import { StorageError, validStorageId, validateRef, verifyBytes, type ObjectRef, type StorageProvider } from './contracts';

/** IDs name concrete immutable storage locations, not movable primary aliases. */
export class StorageRegistry {
  private readonly providers = new Map<string, StorageProvider>();
  constructor(providers: readonly StorageProvider[]) {
    for (const p of providers) {
      validStorageId(p.id);
      if (this.providers.has(p.id)) throw new StorageError('invalid');
      this.providers.set(p.id, p);
    }
  }
  get(id: string): StorageProvider {
    validStorageId(id);
    const provider = this.providers.get(id);
    if (!provider || provider.id !== id) throw new StorageError('unknown_storage');
    return provider;
  }
  async read(ref: ObjectRef): Promise<Uint8Array> {
    validateRef(ref, ref.storageId);
    const bytes = await this.get(ref.storageId).read(ref);
    verifyBytes(ref, bytes);
    return bytes;
  }
  /** Copy and read-back; never switch a DB reference, delete source or auto-failover.
   * Future migration orchestration must record target refs and handle retries/orphans. */
  async copyVerified(ref: ObjectRef, targetId: string): Promise<ObjectRef> {
    validateRef(ref, ref.storageId);
    if (ref.storageId === targetId) throw new StorageError('invalid');
    const target = this.get(targetId);
    const bytes = await this.read(ref);
    const result = await target.put({ key: ref.key, contentType: ref.contentType, bytes });
    validateRef(result, targetId);
    if (result.key !== ref.key || result.contentType !== ref.contentType || result.bytes !== ref.bytes || result.sha256 !== ref.sha256)
      throw new StorageError('integrity');
    await this.read(result);
    return result;
  }
}
