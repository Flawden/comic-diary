import 'server-only';
import { pool } from '@/db';
import type { PoolClient } from 'pg';
import { ACCOUNT_AUTHORITY_ADVISORY_LOCK } from '@/modules/auth/account-administration';
import { canUseFullAccountSession } from '@/modules/auth/registration-activation-policy';
import { AppearanceError, revisionValue, strictObject } from '@/modules/appearance/policy';
import { positiveId, text, uuid, frameUrl } from './policy';
export type Actor = {
    userId: number;
    sessionId: number;
};
// Same lock/order as account administration: authority -> account -> session -> resource.
// This also serializes grant/revoke/select and protects the last-source invariant.
export async function frameTransaction<T>(who: Actor, admin: boolean, run: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        await c.query('SELECT pg_advisory_xact_lock($1)', [ACCOUNT_AUTHORITY_ADVISORY_LOCK]);
        const u = (await c.query('SELECT *, is_active AS "isActive", email_verified_at AS "emailVerifiedAt", verification_required_at AS "verificationRequiredAt" FROM users WHERE id=$1 FOR SHARE', [positiveId(who.userId)])).rows[0];
        if (!u || u.deleted_at || !canUseFullAccountSession(u))
            throw new AppearanceError(401, 'unauthorized');
        if (admin && u.role !== 'ADMIN')
            throw new AppearanceError(403, 'forbidden');
        if (!(await c.query('SELECT id FROM sessions WHERE id=$1 AND user_id=$2 AND expires_at>clock_timestamp() FOR SHARE', [who.sessionId, who.userId])).rowCount)
            throw new AppearanceError(401, 'unauthorized');
        await c.query("SELECT set_config('dracoteka.cosmetic_actor',$1,true)", [String(who.userId)]);
        const result = await run(c);
        await c.query('COMMIT');
        return result;
    }
    catch (e) {
        await c.query('ROLLBACK');
        throw e;
    }
    finally {
        c.release();
    }
}
async function event(c: PoolClient, frame: number, action: string, target: number | null = null) {
    await c.query("INSERT INTO cosmetic_frame_events(frame_id,actor_user_id,target_user_id,action) VALUES($1,nullif(current_setting('dracoteka.cosmetic_actor',true),'')::int,$2,$3)", [frame, target, action]);
}
async function media(c: PoolClient, id: unknown, kind: string) {
    const key = uuid(id);
    if (!(await c.query('SELECT id FROM cosmetic_media WHERE id=$1 AND kind=$2', [key, kind])).rowCount)
        throw new AppearanceError(400, 'invalid_media');
    return key;
}
export async function listFrames(who: Actor, admin = false, search = '', state = '', page = 1, availability = 'all') {
    return frameTransaction(who, admin, async (c) => {
        if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || !['all', 'owned', 'available'].includes(availability))
            throw new AppearanceError(400, 'invalid_page');
        const filter = ` FROM cosmetic_frames f WHERE ($2 OR f.state='PUBLISHED' OR EXISTS(SELECT 1 FROM cosmetic_frame_sources WHERE frame_id=f.id AND user_id=$1))
 AND strpos(lower(f.title||' '||f.description),lower($3))>0 AND ($4='' OR f.state=$4) AND ($5='all' OR $5='owned' AND EXISTS(SELECT 1 FROM cosmetic_frame_sources WHERE frame_id=f.id AND user_id=$1 AND revoked_at IS NULL) OR $5='available' AND NOT EXISTS(SELECT 1 FROM cosmetic_frame_sources WHERE frame_id=f.id AND user_id=$1 AND revoked_at IS NULL))`;
        const args = [who.userId, admin, text(search, 120), state, availability];
        const total = Number((await c.query('SELECT count(*)::int AS n' + filter, args)).rows[0].n);
        const frames = (await c.query(`SELECT f.*,
 (SELECT count(DISTINCT user_id)::int FROM cosmetic_frame_sources WHERE frame_id=f.id AND revoked_at IS NULL) AS owners,
 EXISTS(SELECT 1 FROM cosmetic_frame_sources WHERE frame_id=f.id AND user_id=$1 AND revoked_at IS NULL) AS owned,
 EXISTS(SELECT 1 FROM user_appearance WHERE user_id=$1 AND cosmetic_frame_id=f.id) AS selected,
 (SELECT min(granted_at) FROM cosmetic_frame_sources WHERE frame_id=f.id AND user_id=$1 AND revoked_at IS NULL) AS received_at,
 coalesce((SELECT json_agg(json_build_object('id',d.id,'title',d.title)) FROM achievement_frame_rewards r JOIN achievement_definitions d ON d.id=r.achievement_id WHERE r.frame_id=f.id AND d.state='PUBLISHED'),'[]') AS rewards
` + filter + ' ORDER BY f.id DESC LIMIT 24 OFFSET $6', [...args, (page - 1) * 24])).rows.map(f => ({ ...f, image_url: frameUrl(f.media_id, f.legacy_key) }));
        return { frames, page, total, pages: Math.max(1, Math.ceil(total / 24)), sources: (await c.query(`SELECT s.*,u.display_name,d.title AS achievement_title FROM cosmetic_frame_sources s JOIN users u ON u.id=s.user_id LEFT JOIN achievement_definitions d ON s.kind='ACHIEVEMENT' AND d.id::text=s.source_key WHERE ($2 OR s.user_id=$1) AND s.frame_id=ANY($3::int[]) ORDER BY s.id DESC LIMIT 300`, [who.userId, admin, frames.map(f => f.id)])).rows, events: admin ? (await c.query('SELECT * FROM cosmetic_frame_events ORDER BY id DESC LIMIT 150')).rows : [] };
    });
}
export async function mutateFrame(who: Actor, input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        throw new AppearanceError(400, 'invalid_request');
    const v = input as Record<string, unknown>;
    return frameTransaction(who, true, async (c) => {
        if (v.action === 'create' || v.action === 'save') {
            strictObject(v, v.action === 'create' ? ['action', 'requestId', 'title', 'description', 'mediaId'] : ['action', 'id', 'revision', 'title', 'description', 'mediaId']);
            const title = text(v.title, 80, true), description = text(v.description, 500), image = await media(c, v.mediaId, 'FRAME');
            if (v.action === 'create') {
                const request = uuid(v.requestId), old = (await c.query('SELECT * FROM cosmetic_frames WHERE request_id=$1', [request])).rows[0];
                if (old) {
                    if (old.title !== title || old.description !== description || old.media_id !== image)
                        throw new AppearanceError(409, 'idempotency_conflict');
                    return old;
                }
                const f = (await c.query('INSERT INTO cosmetic_frames(request_id,title,description,media_id,created_by) VALUES($1,$2,$3,$4,$5) RETURNING *', [request, title, description, image, who.userId])).rows[0];
                await event(c, f.id, 'CREATED');
                return f;
            }
            const f = (await c.query("UPDATE cosmetic_frames SET title=$3,description=$4,media_id=$5,revision=revision+1 WHERE id=$1 AND revision=$2 AND state='DRAFT' RETURNING *", [positiveId(v.id), revisionValue(v.revision), title, description, image])).rows[0];
            if (!f)
                throw new AppearanceError(409, 'frame_changed');
            await event(c, f.id, 'UPDATED');
            return f;
        }
        const fid = positiveId(v.id), f = (await c.query('SELECT * FROM cosmetic_frames WHERE id=$1 FOR UPDATE', [fid])).rows[0];
        if (!f)
            throw new AppearanceError(404, 'not_found');
        if (v.action === 'publish' || v.action === 'archive' || v.action === 'public') {
            strictObject(v, v.action === 'public' ? ['action', 'id', 'revision', 'enabled'] : ['action', 'id', 'revision']);
            if (f.revision !== revisionValue(v.revision))
                throw new AppearanceError(409, 'frame_changed');
            if (v.action === 'publish' && f.state !== 'DRAFT' || v.action === 'archive' && f.state === 'ARCHIVED' || v.action === 'public' && (f.state !== 'PUBLISHED' || typeof v.enabled !== 'boolean'))
                throw new AppearanceError(409, 'invalid_state');
            const state = v.action === 'publish' ? 'PUBLISHED' : v.action === 'archive' ? 'ARCHIVED' : f.state;
            const enabled = v.action === 'archive' ? false : v.action === 'public' ? v.enabled : f.public_enabled;
            await c.query('UPDATE cosmetic_frames SET state=$2,public_enabled=$3,revision=revision+1 WHERE id=$1', [fid, state, enabled]);
            await event(c, fid, v.action === 'public' ? (enabled ? 'PUBLIC_STARTED' : 'PUBLIC_STOPPED') : state);
            return { ok: true };
        }
        if (v.action === 'grant') {
            strictObject(v, ['action', 'id', 'userIds', 'requestId', 'reason']);
            if (f.state !== 'PUBLISHED')
                throw new AppearanceError(409, 'published_required');
            if (!Array.isArray(v.userIds) || !v.userIds.length || v.userIds.length > 200)
                throw new AppearanceError(400, 'invalid_users');
            const ids = [...new Set(v.userIds.map(positiveId))].sort((a, b) => a - b), key = uuid(v.requestId), reason = text(v.reason, 240, true);
            if ((await c.query('SELECT id FROM users WHERE id=ANY($1::int[]) AND is_active AND deleted_at IS NULL ORDER BY id FOR SHARE', [ids])).rowCount !== ids.length)
                throw new AppearanceError(404, 'user_unavailable');
            await c.query("SELECT set_config('dracoteka.cosmetic_reason',$1,true)", [reason]);
            await c.query("INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key) SELECT unnest($1::int[]),$2,'MANUAL',$3 ON CONFLICT DO NOTHING", [ids, fid, key]);
            return { ok: true };
        }
        if (v.action === 'revoke' || v.action === 'restore') {
            strictObject(v, ['action', 'id', 'sourceId', 'reason']);
            const reason = text(v.reason, 240, true);
            if (v.action === 'restore' && f.state !== 'PUBLISHED')
                throw new AppearanceError(409, 'published_required');
            const sid = positiveId(v.sourceId);
            if (!(await c.query('SELECT id FROM cosmetic_frame_sources WHERE id=$1 AND frame_id=$2 FOR UPDATE', [sid, fid])).rowCount)
                throw new AppearanceError(404, 'source_not_found');
            await c.query("SELECT set_config('dracoteka.cosmetic_reason',$1,true)", [reason]);
            await c.query('UPDATE cosmetic_frame_sources SET revoked_at=CASE WHEN $2 THEN NULL ELSE clock_timestamp() END WHERE id=$1 AND (revoked_at IS NOT NULL)=$2', [sid, v.action === 'restore']);
            return { ok: true };
        }
        if (v.action === 'recall-public') {
            strictObject(v, ['action', 'id', 'reason']);
            await c.query("SELECT set_config('dracoteka.cosmetic_reason',$1,true)", [text(v.reason, 240, true)]);
            await c.query('UPDATE cosmetic_frames SET public_enabled=false,revision=revision+1 WHERE id=$1', [fid]);
            await c.query("UPDATE cosmetic_frame_sources SET revoked_at=clock_timestamp() WHERE frame_id=$1 AND kind='PUBLIC' AND revoked_at IS NULL", [fid]);
            await event(c, fid, 'PUBLIC_STOPPED');
            return { ok: true };
        }
        throw new AppearanceError(400, 'invalid_action');
    });
}
export async function selectFrame(who: Actor, frameId: unknown, revision: unknown) {
    const fid = frameId === null ? null : positiveId(frameId), version = revisionValue(revision);
    return frameTransaction(who, false, async (c) => {
        const old = (await c.query('SELECT revision,cosmetic_frame_id FROM user_appearance WHERE user_id=$1 FOR UPDATE', [who.userId])).rows[0];
        if ((old?.revision ?? 0) !== version)
            throw new AppearanceError(409, 'appearance_changed');
        if (fid !== null && !(await c.query("SELECT s.id FROM cosmetic_frame_sources s JOIN cosmetic_frames f ON f.id=s.frame_id WHERE s.user_id=$1 AND s.frame_id=$2 AND s.revoked_at IS NULL AND f.state<>'DRAFT'", [who.userId, fid])).rowCount)
            throw new AppearanceError(403, 'frame_unavailable');
        await c.query(`INSERT INTO user_appearance(user_id,cosmetic_frame_id,revision) VALUES($1,$2,1) ON CONFLICT(user_id) DO UPDATE SET cosmetic_frame_id=$2,selected_frame=NULL,revision=user_appearance.revision+1,updated_at=clock_timestamp()`, [who.userId, fid]);
        if (fid !== null || old?.cosmetic_frame_id)
            await event(c, fid ?? old.cosmetic_frame_id, fid === null ? 'REMOVED' : 'SELECTED', who.userId);
        return { revision: version + 1 };
    });
}
export async function claimPublic(who: Actor, id: unknown) {
    return frameTransaction(who, false, async (c) => {
        const fid = positiveId(id);
        if (!(await c.query("SELECT id FROM cosmetic_frames WHERE id=$1 AND state='PUBLISHED' AND public_enabled FOR SHARE", [fid])).rowCount)
            throw new AppearanceError(409, 'frame_unavailable');
        if ((await c.query("SELECT id FROM cosmetic_frame_sources WHERE user_id=$1 AND frame_id=$2 AND kind='PUBLIC' AND source_key='public' AND revoked_at IS NOT NULL", [who.userId, fid])).rowCount)
            throw new AppearanceError(403, 'explicitly_revoked');
        await c.query("INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key) VALUES($1,$2,'PUBLIC','public') ON CONFLICT DO NOTHING", [who.userId, fid]);
        return { ok: true };
    });
}
export async function findUsers(who: Actor, query: string) {
    return frameTransaction(who, true, async (c) => (await c.query(`SELECT id,display_name,email FROM users WHERE is_active AND deleted_at IS NULL AND (strpos(lower(display_name||' '||email),lower($1))>0 OR id::text=$1) ORDER BY (id::text=$1) DESC,display_name,id LIMIT 25`, [text(query, 120)])).rows);
}
export async function achievementDecorations(c: Pick<PoolClient, 'query'> = pool) {
    return (await c.query(`SELECT d.id,d.title,d.state,a.image_id,a.category,coalesce(a.rarity,'Обычная') AS rarity,coalesce(a.revision,0) AS revision,
 coalesce((SELECT json_agg(json_build_object('id',f.id,'title',f.title,'state',f.state,'image_url',CASE WHEN f.media_id IS NOT NULL THEN '/media/rewards/'||f.media_id||'.webp' ELSE '/avatar-frames/beta-dragon-2026.webp' END)) FROM achievement_frame_rewards r JOIN cosmetic_frames f ON f.id=r.frame_id WHERE r.achievement_id=d.id),'[]') AS frames
 FROM achievement_definitions d LEFT JOIN achievement_cosmetics a ON a.achievement_id=d.id ORDER BY d.id`)).rows;
}
export async function saveAchievementCosmetics(who: Actor, input: unknown) {
    const v = strictObject(input, ['id', 'revision', 'imageId', 'category', 'rarity', 'frameIds']);
    return frameTransaction(who, true, async (c) => {
        const aid = positiveId(v.id);
        if (!(await c.query("SELECT id FROM achievement_definitions WHERE id=$1 AND state<>'ARCHIVED' FOR UPDATE", [aid])).rowCount)
            throw new AppearanceError(409, 'definition_unavailable');
        if (!Array.isArray(v.frameIds) || v.frameIds.length > 20)
            throw new AppearanceError(400, 'invalid_frames');
        const frames = [...new Set(v.frameIds.map(positiveId))];
        if ((await c.query("SELECT id FROM cosmetic_frames WHERE id=ANY($1::int[]) AND state='PUBLISHED' FOR SHARE", [frames])).rowCount !== frames.length)
            throw new AppearanceError(400, 'invalid_frames');
        const image = v.imageId === null ? null : await media(c, v.imageId, 'ACHIEVEMENT');
        const old = (await c.query('SELECT revision FROM achievement_cosmetics WHERE achievement_id=$1 FOR UPDATE', [aid])).rows[0];
        if ((old?.revision ?? 0) !== revisionValue(v.revision))
            throw new AppearanceError(409, 'definition_changed');
        await c.query(`INSERT INTO achievement_cosmetics(achievement_id,image_id,category,rarity) VALUES($1,$2,$3,$4) ON CONFLICT(achievement_id) DO UPDATE SET image_id=$2,category=$3,rarity=$4,revision=achievement_cosmetics.revision+1`, [aid, image, text(v.category, 80), text(v.rarity, 40, true)]);
        // Removing a reward association stops future grants; it never silently recalls earned awards.
        await c.query('DELETE FROM achievement_frame_rewards WHERE achievement_id=$1 AND NOT(frame_id=ANY($2::int[]))', [aid, frames]);
        await c.query('INSERT INTO achievement_frame_rewards(achievement_id,frame_id) SELECT $1,unnest($2::int[]) ON CONFLICT DO NOTHING', [aid, frames]);
        await c.query(`INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key) SELECT g.user_id,r.frame_id,'ACHIEVEMENT',g.achievement_id::text FROM achievement_grants g JOIN achievement_frame_rewards r ON r.achievement_id=g.achievement_id JOIN cosmetic_frames f ON f.id=r.frame_id JOIN achievement_definitions d ON d.id=g.achievement_id JOIN users u ON u.id=g.user_id WHERE g.achievement_id=$1 AND g.revoked_at IS NULL AND f.state='PUBLISHED' AND d.state='PUBLISHED' AND u.is_active AND u.deleted_at IS NULL ON CONFLICT DO NOTHING`, [aid]);
        await c.query("INSERT INTO achievement_events(achievement_id,actor_user_id,action,reason) VALUES($1,$2,'UPDATED','Обновлены косметические награды')", [aid, who.userId]);
        return { ok: true };
    });
}
export async function frameHistory(who: Actor, id: unknown, sourceBefore = 0, eventBefore = 0) {
    const fid = positiveId(id);
    for (const cursor of [sourceBefore, eventBefore])
        if (!Number.isSafeInteger(cursor) || cursor < 0)
            throw new AppearanceError(400, 'invalid_cursor');
    return frameTransaction(who, true, async (c) => {
        const frame = (await c.query('SELECT id,title,state FROM cosmetic_frames WHERE id=$1', [fid])).rows[0];
        if (!frame)
            throw new AppearanceError(404, 'not_found');
        const sources = (await c.query(`SELECT s.*,u.display_name,d.title AS achievement_title FROM cosmetic_frame_sources s JOIN users u ON u.id=s.user_id LEFT JOIN achievement_definitions d ON s.kind='ACHIEVEMENT' AND d.id::text=s.source_key WHERE s.frame_id=$1 AND ($2::bigint=0 OR s.id<$2) ORDER BY s.id DESC LIMIT 51`, [fid, sourceBefore])).rows;
        const events = (await c.query('SELECT * FROM cosmetic_frame_events WHERE frame_id=$1 AND ($2::bigint=0 OR id<$2) ORDER BY id DESC LIMIT 51', [fid, eventBefore])).rows;
        return { frame, sources: sources.slice(0, 50), events: events.slice(0, 50), nextSource: sources.length > 50 ? sources[49].id : null, nextEvent: events.length > 50 ? events[49].id : null };
    });
}
