import { StorageError, validStorageId, type ObjectRef } from '../storage/contracts';
import { StorageRegistry } from '../storage/registry';
import { LOCAL_READER_STORAGE, putReaderPage, providerPageRef, readerThumbnailRef } from './asset-storage';
import { prepareReaderImage } from './prepare-upload';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export type ReaderUploadPair = Readonly<{
  original: ObjectRef; thumbnail: ObjectRef; width: number; height: number;
}>;
/** No route invokes this yet. Caller MUST authorize, reserve quota and durably
 * journal the unique attempt ID and both keys BEFORE calling. A failed operation
 * can leave immutable versions; do not retry blindly or delete automatically. */
export function readerUploadKeys(pageId: string, attemptId: string) {
  if (typeof pageId !== 'string' || typeof attemptId !== 'string' || !uuid.test(pageId) || !uuid.test(attemptId))
    throw new StorageError('invalid');
  return Object.freeze({ original: `reader-objects/${pageId}/${attemptId}/original`,
    thumbnail: `reader-thumbnails/${pageId}/${attemptId}/thumbnail.webp` });
}
export async function writeReaderUploadPair(registry: StorageRegistry, storageId: string, pageId: string, attemptId: string,
    input: Uint8Array, reservedBytes: number): Promise<ReaderUploadPair> {
  validStorageId(storageId);
  if (storageId === LOCAL_READER_STORAGE || !Number.isSafeInteger(reservedBytes) || reservedBytes < 1)
    throw new StorageError('invalid');
  const keys = readerUploadKeys(pageId, attemptId);
  registry.get(storageId); // reject unknown destination before decoding
  const prepared = await prepareReaderImage(input);
  if (prepared.original.length + prepared.thumbnail.length > reservedBytes) throw new StorageError('quota');
  const original = await putReaderPage(registry, storageId, keys.original, prepared.original, prepared.mime);
  await registry.read(original);
  const thumbnail = await putReaderPage(registry, storageId, keys.thumbnail, prepared.thumbnail, 'image/webp');
  await registry.read(thumbnail);
  const pair = Object.freeze({ original, thumbnail, width: prepared.width, height: prepared.height });
  readerUploadRow(pair); // prove compatibility with the read locators before returning
  return pair;
}
/** All locator fields must be written in one authorized DB transaction by caller.
 * This function never touches DB or makes a page READY. */
export function readerUploadRow(pair: ReaderUploadPair) {
  const p = pair.original, t = pair.thumbnail;
  if (p.storageId !== t.storageId || t.contentType !== 'image/webp' || p.key === t.key)
    throw new StorageError('integrity');
  const row = Object.freeze({ storage_id: p.storageId, asset_key: p.key, version_id: p.versionId,
    sha256: p.sha256, bytes: p.bytes, mime: p.contentType, width: pair.width, height: pair.height,
    thumbnail_key: t.key, thumbnail_version_id: t.versionId, thumbnail_sha256: t.sha256, thumbnail_bytes: t.bytes });
  providerPageRef(row); readerThumbnailRef(row);
  return row;
}
