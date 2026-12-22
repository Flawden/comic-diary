import { StorageError, verifyBytes, type ObjectRef } from '../storage/contracts';
import { StorageRegistry } from '../storage/registry';
import { providerPageRef, readerThumbnailRef, type ReaderThumbnailRow } from './asset-storage';

// Internal worker primitive only. Caller selects authorized frozen provider rows,
// admits bounded network work, and later rechecks the full locator group in DB.
// This batch is NOT durable evidence or authority to write a binding.
export const MAX_FROZEN_MEDIA_ROWS = 64;
export const MAX_FROZEN_MEDIA_BATCH_BYTES = 64 * 1024 * 1024;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export type FrozenMediaRow = ReaderThumbnailRow & {
  page_id: string; edition_id: string; edition_state: string; status: string;
};
export type FrozenMediaMember = Readonly<{ pageId: string; editionId: string; variant: 'FULL' | 'THUMB' }>;
export type FrozenMediaGroup = Readonly<{ ref: ObjectRef; members: readonly FrozenMediaMember[] }>;
export type VerifiedFrozenMediaGroup = Readonly<{ group: FrozenMediaGroup; verifiedAt: string }>;
function locator(ref: ObjectRef): string {
  return JSON.stringify([ref.storageId, ref.key, ref.versionId]);
}
function sameMetadata(a: ObjectRef, b: ObjectRef): boolean {
  return a.sha256 === b.sha256 && a.bytes === b.bytes && a.contentType === b.contentType;
}
/** Validate the whole bounded batch before any storage I/O. Group by physical
 * locator, never SHA alone. Shared bytes do not confer shared reader permissions. */
export function planFrozenMedia(rows: readonly FrozenMediaRow[], byteBudget: number) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_FROZEN_MEDIA_ROWS ||
      !Number.isSafeInteger(byteBudget) || byteBudget < 1 || byteBudget > MAX_FROZEN_MEDIA_BATCH_BYTES)
    throw new StorageError('invalid');
  const groups = new Map<string, { ref: ObjectRef; members: FrozenMediaMember[] }>();
  const pages = new Set<string>();
  let bytes = 0;
  for (const row of rows) {
    if (!row || typeof row.page_id !== 'string' || typeof row.edition_id !== 'string' ||
        !uuid.test(row.page_id) || !uuid.test(row.edition_id) || pages.has(row.page_id) ||
        !['PUBLISHED', 'RETIRED'].includes(row.edition_state) || row.status !== 'READY')
      throw new StorageError('invalid');
    pages.add(row.page_id);
    const add = (ref: ObjectRef, variant: FrozenMediaMember['variant']) => {
      const key = locator(ref), existing = groups.get(key);
      if (existing && !sameMetadata(existing.ref, ref)) throw new StorageError('integrity');
      const member = Object.freeze({ pageId: row.page_id, editionId: row.edition_id, variant });
      if (existing) existing.members.push(member);
      else {
        bytes += ref.bytes;
        if (bytes > byteBudget) throw new StorageError('quota');
        groups.set(key, { ref, members: [member] });
      }
    };
    add(providerPageRef(row), 'FULL');
    const thumb = [row.thumbnail_key, row.thumbnail_version_id, row.thumbnail_sha256, row.thumbnail_bytes];
    if (thumb.some(value => value != null)) add(readerThumbnailRef(row), 'THUMB');
  }
  return Object.freeze({ bytes, groups: Object.freeze(Array.from(groups.values(), g =>
    Object.freeze({ ref: g.ref, members: Object.freeze(g.members) }))) });
}
/** Read exact immutable versions, one at a time. No put, sign, DB or cleanup.
 * Returns no result on partial failure. Retries must reread; no cached proof.
 * Metadata/MIME consistency is a provider contract, not image decoding. */
export async function verifyFrozenMedia(registry: StorageRegistry, rows: readonly FrozenMediaRow[], byteBudget: number): Promise<readonly VerifiedFrozenMediaGroup[]> {
  const plan = planFrozenMedia(rows, byteBudget);
  for (const group of plan.groups) registry.get(group.ref.storageId);
  const verified: VerifiedFrozenMediaGroup[] = [];
  for (const group of plan.groups) {
    const data = await registry.read(group.ref);
    if (!(data instanceof Uint8Array)) throw new StorageError('integrity');
    verifyBytes(group.ref, data);
    verified.push(Object.freeze({ group, verifiedAt: new Date().toISOString() }));
  }
  return Object.freeze(verified);
}
