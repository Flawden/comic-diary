import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { StorageError, type ObjectRef } from '../storage/contracts';
import type { StorageRegistry } from '../storage/registry';
import { MAX_FROZEN_MEDIA_ROWS, planFrozenMedia, verifyFrozenMedia, type FrozenMediaRow } from './verify-frozen-media';

// Internal, trusted worker primitive. No HTTP entry point, schedule, or live
// invocation. The future job layer must authorize and admit each batch.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const selectRows = `SELECT p.id AS page_id,p.edition_id,e.state AS edition_state,p.status,
 p.storage_id,p.asset_key,p.version_id,p.sha256,p.bytes,p.mime,
 p.thumbnail_key,p.thumbnail_version_id,p.thumbnail_sha256,p.thumbnail_bytes
 FROM reader_pages p JOIN reader_editions e ON e.id=p.edition_id
 WHERE p.id=ANY($1::uuid[]) ORDER BY p.id`;
async function rows(db: Pool | PoolClient, ids: string[], lock = false): Promise<FrozenMediaRow[]> {
  const r = await db.query<FrozenMediaRow>(selectRows + (lock ? ' FOR SHARE OF p,e' : ''), [ids]);
  if (r.rows.length !== ids.length) throw new StorageError('integrity');
  return r.rows;
}
const identity = (r: ObjectRef) => [r.storageId, r.key, r.versionId];
const metadata = (r: ObjectRef) => [r.sha256, r.bytes, r.contentType];

// Inspect all current frozen references to this exact locator, including
// pages outside the selected batch. No global SHA deduplication.
async function rejectConflictingReferences(db: PoolClient, ref: ObjectRef) {
  const conflict = await db.query(`SELECT 1 FROM reader_pages p JOIN reader_editions e ON e.id=p.edition_id
    WHERE p.status='READY' AND e.state IN ('PUBLISHED','RETIRED') AND p.storage_id=$1 AND (
     (p.asset_key=$2 AND p.version_id=$3 AND (p.sha256,p.bytes,p.mime) IS DISTINCT FROM ($4::text,$5::int,$6::text)) OR
     (p.thumbnail_key=$2 AND p.thumbnail_version_id=$3 AND (p.thumbnail_sha256,p.thumbnail_bytes,'image/webp'::text) IS DISTINCT FROM ($4::text,$5::int,$6::text))) LIMIT 1`,
    [...identity(ref), ...metadata(ref)]);
  if (conflict.rows.length) throw new StorageError('integrity');
}

type Origin = { id: string; content_id: string; sha256: string; bytes: number; mime: string };
async function originFor(db: PoolClient, ref: ObjectRef, verifiedAt: string): Promise<Origin> {
  const old = await db.query<Origin>(`SELECT id,content_id,sha256,bytes,mime FROM media_placements
    WHERE storage_id=$1 AND object_key=$2 AND version_id=$3`, identity(ref));
  if (old.rows.length) {
    const origin = old.rows[0];
    if (origin.sha256 !== ref.sha256 || origin.bytes !== ref.bytes || origin.mime !== ref.contentType)
      throw new StorageError('integrity');
    // Never reset a migrated pointer to the origin, or manufacture a missing pointer.
    const active = await db.query('SELECT placement_id FROM media_active_placements WHERE content_id=$1 FOR SHARE', [origin.content_id]);
    if (active.rows.length !== 1) throw new StorageError('integrity');
    return origin;
  }
  const content = randomUUID(), placement = randomUUID();
  await db.query('INSERT INTO media_contents(id,sha256,bytes,mime) VALUES($1,$2,$3,$4)', [content,...metadata(ref)]);
  await db.query(`INSERT INTO media_placements(id,content_id,storage_id,object_key,version_id,sha256,bytes,mime,verified_at,verification_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [placement,content,...identity(ref),...metadata(ref),verifiedAt,randomUUID()]);
  await db.query('INSERT INTO media_active_placements(content_id,placement_id) VALUES($1,$2)', [content,placement]);
  return {id: placement, content_id: content, sha256: ref.sha256, bytes: ref.bytes, mime: ref.contentType};
}

/** Selected page IDs only; no external caller can submit a verification receipt.
 * Network reads happen before BEGIN. Re-read and lock the selected rows, compare
 * exact normalized plans, then write every variant in a single transaction.
 * Failure is retriable by rereading actual bytes; no partial commits or cleanup. */
export async function bindFrozenMediaBatch(pool: Pool, registry: StorageRegistry, pageIds: readonly string[], byteBudget: number) {
  if (!Array.isArray(pageIds) || pageIds.length < 1 || pageIds.length > MAX_FROZEN_MEDIA_ROWS ||
      pageIds.some(id => typeof id !== 'string' || !uuid.test(id)) || new Set(pageIds).size !== pageIds.length)
    throw new StorageError('invalid');
  const ids = [...pageIds].sort();
  const selected = await rows(pool, ids);
  const verified = await verifyFrozenMedia(registry, selected, byteBudget);
  const before = JSON.stringify(verified.map(v => v.group));
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await client.query("SET LOCAL lock_timeout='2000ms'");
    await client.query("SET LOCAL statement_timeout='5000ms'");
    // Serializes cooperating binding workers; unique constraints and transaction
    // rollback remain the final protection. Other writers need 05A2C compatibility.
    const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(hashtextextended('dracoteka:frozen-media-binding:v1',0)) AS locked");
    if (lock.rows[0]?.locked !== true) throw new StorageError('unavailable');
    const current = planFrozenMedia(await rows(client, ids, true), byteBudget);
    if (JSON.stringify(current.groups) !== before) throw new StorageError('integrity');
    for (const {group} of verified) await rejectConflictingReferences(client, group.ref);
    let createdBindings = 0, reusedBindings = 0;
    for (const {group, verifiedAt} of verified) {
      const origin = await originFor(client, group.ref, verifiedAt);
      for (const member of group.members) {
        const existing = await client.query<{edition_id: string; content_id: string; origin_placement_id: string}>(`SELECT edition_id,content_id,origin_placement_id FROM reader_page_media_bindings WHERE page_id=$1 AND variant=$2`, [member.pageId,member.variant]);
        if (existing.rows.length) {
          const b = existing.rows[0];
          if (b.edition_id !== member.editionId || b.content_id !== origin.content_id || b.origin_placement_id !== origin.id) throw new StorageError('integrity');
          reusedBindings++;
        } else {
          await client.query('INSERT INTO reader_page_media_bindings(page_id,edition_id,variant,content_id,origin_placement_id) VALUES($1,$2,$3,$4,$5)', [member.pageId,member.editionId,member.variant,origin.content_id,origin.id]);
          createdBindings++;
        }
      }
    }
    await client.query('COMMIT');
    return {createdBindings,reusedBindings,verifiedObjects:verified.length,verifiedBytes:current.bytes};
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    throw error;
  } finally { client.release(discard); }
}
