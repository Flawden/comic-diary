import { randomUUID } from 'node:crypto';
import { StorageError, validStorageId, snapshotWrite, validateRef, verifyBytes, type ObjectRef, type ObjectWrite, type StorageProvider } from './contracts';

/** Bounded in-memory adapter for unit tests. No runtime factory selects it. */
export class MemoryStorageProvider implements StorageProvider {
  readonly id: string;
  private readonly objects = new Map<string, {ref: ObjectRef; bytes: Buffer}>();
  private used = 0;
  constructor(id: string, private readonly quotaBytes = 32 * 1024 * 1024) {
    validStorageId(id);
    if (!Number.isSafeInteger(quotaBytes) || quotaBytes < 1) throw new StorageError('invalid');
    this.id = id;
  }
  async put(input: ObjectWrite): Promise<ObjectRef> {
    const item = snapshotWrite(this.id, input, randomUUID());
    if (this.used + item.ref.bytes > this.quotaBytes) throw new StorageError('quota');
    this.objects.set(item.ref.versionId, item);
    this.used += item.ref.bytes;
    return item.ref;
  }
  async read(ref: ObjectRef): Promise<Uint8Array> {
    validateRef(ref, this.id);
    const item = this.objects.get(ref.versionId);
    if (!item || item.ref.key !== ref.key) throw new StorageError('not_found');
    if (item.ref.contentType !== ref.contentType) throw new StorageError('integrity');
    verifyBytes(ref, item.bytes);
    return Buffer.from(item.bytes);
  }
}
