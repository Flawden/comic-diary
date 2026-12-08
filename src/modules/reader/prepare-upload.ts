import sharp from 'sharp';
import { StorageError, MAX_MEDIA_OBJECT_BYTES, type MediaMime } from '../storage/contracts';
import { MAX_READER_THUMBNAIL_BYTES } from './asset-storage';

export const MAX_READER_IMAGE_PIXELS = 12_000_000;
export type PreparedReaderImage = Readonly<{
  original: Buffer; thumbnail: Buffer; mime: MediaMime; width: number; height: number;
}>;

/** Server-side processing boundary. Call only under a bounded decode admission gate.
 * Preserve original encoded bytes. Never trust MIME, dimensions or a client thumbnail. */
export async function prepareReaderImage(input: Uint8Array): Promise<PreparedReaderImage> {
  if (!(input instanceof Uint8Array) || input.byteLength < 1 || input.byteLength > MAX_MEDIA_OBJECT_BYTES)
    throw new StorageError('invalid');
  const original = Buffer.from(input);
  try {
    const image = sharp(original, { limitInputPixels: MAX_READER_IMAGE_PIXELS, failOn: 'error' }).timeout({ seconds: 5 });
    const meta = await image.metadata();
    const { width, height, format } = meta;
    if (!width || !height || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
        width * height > MAX_READER_IMAGE_PIXELS || !['jpeg','png','webp'].includes(format ?? '') || (meta.pages ?? 1) !== 1)
      throw new StorageError('invalid');
    // Force full decode (not just headers) before writing any object.
    await image.stats();
    const thumbnail = await image.clone().resize({ width: 160, height: 160, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 65 }).toBuffer();
    if (!thumbnail.length || thumbnail.length > MAX_READER_THUMBNAIL_BYTES) throw new StorageError('invalid');
    return Object.freeze({ original, thumbnail, width, height, mime: `image/${format}` as MediaMime });
  } catch { throw new StorageError('invalid'); }
}
