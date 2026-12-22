import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { StorageError, validStorageId, snapshotWrite, validateRef, verifyBytes, sha256, type ObjectRef, type ObjectWrite, type StorageProvider } from './contracts';

/** Explicit local-only adapter. Root must be an existing dedicated private directory,
 * owned by the process user, with no untrusted writers or symlink components.
 * Not a replacement for existing production MEDIA_ROOT. No runtime selector. */
export class FilesystemStorageProvider implements StorageProvider {
  private constructor(readonly id: string, private readonly root: string) {}
  static async create(id: string, root: string): Promise<FilesystemStorageProvider> {
    validStorageId(id);
    if (!isAbsolute(root) || resolve(root) !== root || root === '/') throw new StorageError('invalid');
    const stat = await lstat(root);
    if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(root) !== root || (stat.mode & 0o077) !== 0 || typeof process.getuid !== 'function' || stat.uid !== process.getuid())
      throw new StorageError('invalid');
    return new FilesystemStorageProvider(id, root);
  }
  private location(ref: ObjectRef): string {
    validateRef(ref, this.id);
    // Fixed-length flat filename; user key and opaque version never enter a path.
    return join(this.root, sha256(Buffer.from(JSON.stringify([ref.storageId, ref.key, ref.versionId, ref.contentType]))) + '.object');
  }
  async put(input: ObjectWrite): Promise<ObjectRef> {
    const { ref, bytes } = snapshotWrite(this.id, input, randomUUID());
    const file = this.location(ref);
    let handle;
    let created = false;
    try {
      handle = await open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      created = true;
      await handle.writeFile(bytes);
      await handle.sync();
      await handle.close(); handle = undefined;
      // Version is returned only after write+sync+close. No published reference
      // can point at a partial write; a crash can leave an unreferenced object.
      return ref;
    } catch {
      if (handle) await handle.close().catch(() => undefined);
      if (created) await unlink(file).catch(() => undefined);
      throw new StorageError('unavailable');
    }
  }
  async read(ref: ObjectRef): Promise<Uint8Array> {
    const file = this.location(ref);
    let handle;
    try {
      handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== ref.bytes) throw new StorageError('integrity');
      const bytes = Buffer.alloc(ref.bytes);
      let position = 0;
      while (position < bytes.length) {
        const {bytesRead} = await handle.read(bytes, position, bytes.length - position, position);
        if (!bytesRead) throw new StorageError('integrity');
        position += bytesRead;
      }
      const tail = await handle.read(Buffer.alloc(1), 0, 1, position);
      if (tail.bytesRead !== 0) throw new StorageError('integrity');
      verifyBytes(ref, bytes);
      return bytes;
    } catch (error) {
      if (error instanceof StorageError) throw error;
      throw new StorageError((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'not_found' : 'unavailable');
    } finally { if (handle) await handle.close(); }
  }
}
