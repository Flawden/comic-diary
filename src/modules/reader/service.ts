import 'server-only';
import {isStagingFixture,stagingFixture} from './staging-fixture';
import { pool } from '@/db';
import type { PoolClient } from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import { hasPermission } from '@/modules/auth/permissions';
import { canUseFullAccountSession } from '@/modules/auth/registration-activation-policy';
import { SHARED_CATALOG_ADVISORY_LOCK } from '@/modules/catalog/canonical-catalog-write';
import { WholeError } from '@/modules/whole-comic/policy';
import type { InvitationActor } from '@/modules/auth/beta-invitation-admin';
const hash = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
import { requireReader, localAdapter } from './config';
export { enabled, requireReader, localAdapter } from './config';
const uuid = (x: unknown) => { if (typeof x !== 'string' || !x.match(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i))
    throw new WholeError(400, 'invalid_id'); return x; };
const integer = (x: unknown) => { if (!Number.isSafeInteger(x) || Number(x) < 0)
    throw new WholeError(400, 'invalid_number'); return Number(x); };
async function transaction<T>(actor: InvitationActor, admin: boolean, fn: (c: PoolClient) => Promise<T>) { requireReader(); const c = await pool.connect(); try {
    await c.query('BEGIN');
    const u = (await c.query('SELECT id,role,is_active AS "isActive",email_verified_at AS "emailVerifiedAt",verification_required_at AS "verificationRequiredAt" FROM users WHERE id=$1 FOR SHARE', [actor.userId])).rows[0];
    if (!u || !canUseFullAccountSession(u) || !(await c.query('SELECT 1 FROM sessions WHERE id=$1 AND user_id=$2 AND expires_at>clock_timestamp() FOR SHARE', [actor.sessionId, actor.userId])).rowCount)
        throw new WholeError(401, 'unauthorized');
    if (admin && !hasPermission(u.role, 'ADMIN_USERS'))
        throw new WholeError(403, 'forbidden');
    if (admin)
        await c.query('SELECT pg_advisory_xact_lock($1)', [SHARED_CATALOG_ADVISORY_LOCK]);
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
}
catch (e) {
    await c.query('ROLLBACK');
    throw e;
}
finally {
    c.release();
} }
async function book(c: PoolClient, id: number, actor: InvitationActor, manage = false) { const r = (await c.query("SELECT c.id,c.title,c.slug,s.mode,s.published_reader_edition_id FROM comics c JOIN comic_reading_settings s ON s.comic_id=c.id WHERE c.id=$1 AND (c.visibility='SHARED' OR c.owner_user_id=$2) AND ($3::boolean OR c.publication_status='PUBLISHED')", [id, actor.userId, manage])).rows[0]; if (!r || r.mode !== 'WHOLE')
    throw new WholeError(404, 'not_found'); return r; }
async function locked(c: PoolClient, id: string) { const e = (await c.query('SELECT * FROM reader_editions WHERE id=$1 FOR UPDATE', [uuid(id)])).rows[0]; if (!e)
    throw new WholeError(404, 'not_found'); return e; }
async function snapshot(c: PoolClient, id: string, userId: number) { const e = (await c.query('SELECT * FROM reader_editions WHERE id=$1', [id])).rows[0]; const pages = (await c.query('SELECT id,position,filename,status,width,height,bytes,mime,version_id FROM reader_pages WHERE edition_id=$1 ORDER BY position', [id])).rows; const progress = (await c.query('SELECT p.completed,p.revision,c.page_id,c.page_offset,c.mode FROM reader_progress p LEFT JOIN reader_cursors c USING(user_id,edition_id) WHERE p.user_id=$1 AND p.edition_id=$2', [userId, id])).rows[0] ?? { completed: 0, revision: 0, page_id: pages[0]?.id, page_offset: 0, mode: 'vertical' }; return { edition: e, pages, progress }; }
export async function read(actor: InvitationActor, comicId: number, previewId?: string) { return transaction(actor, !!previewId, async (c) => { const b = await book(c, comicId, actor, !!previewId); const id = previewId ? uuid(previewId) : b.published_reader_edition_id; if (!id)
    throw new WholeError(404, 'not_published'); const e = (await c.query('SELECT * FROM reader_editions WHERE id=$1 AND comic_id=$2', [id, comicId])).rows[0]; if (!e || (!previewId && e.state !== 'PUBLISHED'))
    throw new WholeError(404, 'not_found'); const canSave=!!(await c.query('SELECT 1 FROM user_comics WHERE user_id=$1 AND comic_id=$2 AND in_library=true',[actor.userId,comicId])).rowCount;return { title: b.title, slug:b.slug,canSave, ...await snapshot(c, id, actor.userId), preview: !!previewId }; }); }
export async function editions(actor: InvitationActor, comicId: number) { return transaction(actor, true, async (c) => { await book(c, comicId, actor, true); return (await c.query('SELECT * FROM reader_editions WHERE comic_id=$1 ORDER BY created_at DESC', [comicId])).rows; }); }
export async function create(actor: InvitationActor, input: Record<string, unknown>) { return transaction(actor, true, async (c) => { const comicId = integer(input.comicId), requestId = uuid(input.requestId); await book(c, comicId, actor, true); if (!Array.isArray(input.names) || !input.names.length || input.names.length > 500 || input.names.some(x => typeof x !== 'string' || !x.length || x.length > 200 || /[\\/\x00]/.test(x)))
    throw new WholeError(400, 'invalid_files'); const names = [...input.names] as string[]; names.sort((a, b) => a.localeCompare(b, 'ru', { numeric: true })); const fingerprint = hash(JSON.stringify({ comicId, names })); await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [actor.userId + requestId]); const old = (await c.query('SELECT * FROM reader_upload_sessions WHERE user_id=$1 AND request_id=$2', [actor.userId, requestId])).rows[0]; if (old) {
    if (old.request_sha !== fingerprint)
        throw new WholeError(409, 'idempotency_conflict');
    return snapshot(c, old.edition_id, actor.userId);
} const id = randomUUID(); await c.query('INSERT INTO reader_editions(id,comic_id,created_by) VALUES($1,$2,$3)', [id, comicId, actor.userId]); for (let i = 0; i < names.length; i++)
    await c.query('INSERT INTO reader_pages(id,edition_id,position,filename) VALUES($1,$2,$3,$4)', [randomUUID(), id, i + 1, names[i]]); await c.query('INSERT INTO reader_upload_sessions(id,edition_id,user_id,request_id,request_sha) VALUES($1,$2,$3,$4,$5)', [randomUUID(), id, actor.userId, requestId, fingerprint]); return snapshot(c, id, actor.userId); }); }
export async function mutate(actor: InvitationActor, input: Record<string, unknown>) { return transaction(actor, true, async (c) => { const e = await locked(c, String(input.editionId)); await book(c, e.comic_id, actor, true); if(input.action==='retire'){if(e.state==='RETIRED'&&e.revision===integer(input.revision)+1)return snapshot(c,e.id,actor.userId);if(e.state!=='PUBLISHED'||e.revision!==integer(input.revision))throw new WholeError(409,'revision_conflict');await c.query("UPDATE reader_editions SET state='RETIRED',revision=revision+1 WHERE id=$1",[e.id]);await c.query('UPDATE comic_reading_settings SET published_reader_edition_id=NULL WHERE comic_id=$1 AND published_reader_edition_id=$2',[e.comic_id,e.id]);return snapshot(c,e.id,actor.userId);}if (input.action === 'publish' && e.state === 'PUBLISHED') {
    if (input.manifestRevision !== e.revision - 1)
        throw new WholeError(409, 'revision_conflict');
    return snapshot(c, e.id, actor.userId);
} if (e.state !== 'DRAFT' || e.revision !== integer(input.revision))
    throw new WholeError(409, 'revision_conflict'); if (input.action === 'reorder') {
    if (!Array.isArray(input.ids))
        throw new WholeError(400, 'invalid_order');
    const ids = input.ids.map(uuid), pages = (await c.query('SELECT id FROM reader_pages WHERE edition_id=$1', [e.id])).rows.map(p => p.id);
    if (ids.length !== pages.length || new Set(ids).size !== ids.length || ids.some(id => !pages.includes(id)))
        throw new WholeError(400, 'invalid_order');
    for (let i = 0; i < ids.length; i++)
        await c.query('UPDATE reader_pages SET position=$1 WHERE id=$2', [i + 1, ids[i]]);
    await c.query('UPDATE reader_editions SET revision=revision+1 WHERE id=$1', [e.id]);
}
else if (input.action === 'publish') {
    const pages = (await c.query('SELECT id,position,status,version_id,sha256 FROM reader_pages WHERE edition_id=$1 ORDER BY position', [e.id])).rows;
    if (!pages.length || pages.some((p, i) => p.status !== 'READY' || p.position !== i + 1))
        throw new WholeError(409, 'incomplete');
    await c.query('SELECT 1 FROM comic_reading_settings WHERE comic_id=$1 FOR UPDATE', [e.comic_id]);
    await c.query("UPDATE reader_editions SET state='PUBLISHED',revision=revision+1,manifest_sha=$2 WHERE id=$1", [e.id, hash(JSON.stringify(pages))]);
    await c.query('UPDATE comic_reading_settings SET published_reader_edition_id=$1,total_pages=$2 WHERE comic_id=$3', [e.id, pages.length, e.comic_id]);
}
else
    throw new WholeError(400, 'invalid_action'); return snapshot(c, e.id, actor.userId); }); }
export async function upload(actor: InvitationActor, pageId: string, bytes: Buffer, metadata: {
    width: number;
    height: number;
    mime: string;
}) { localAdapter(); return transaction(actor, true, async (c) => { let p = (await c.query('SELECT * FROM reader_pages WHERE id=$1', [uuid(pageId)])).rows[0]; if (!p)
    throw new WholeError(404, 'not_found'); const e = await locked(c, p.edition_id); p = (await c.query('SELECT * FROM reader_pages WHERE id=$1 FOR UPDATE', [p.id])).rows[0]; await book(c, e.comic_id, actor, true); if (e.state !== 'DRAFT')
    throw new WholeError(409, 'immutable'); if (!(await c.query('SELECT 1 FROM reader_upload_sessions WHERE edition_id=$1 AND user_id=$2 AND expires_at>now()', [e.id, actor.userId])).rowCount)
    throw new WholeError(403, 'session_expired'); const sha = hash(bytes), version = randomUUID(); if (p.status === 'READY') {
    if (p.sha256 !== sha)
        throw new WholeError(409, 'different_file');
    return snapshot(c, e.id, actor.userId);
} const sum = Number((await c.query('SELECT coalesce(sum(bytes),0) n FROM reader_pages WHERE edition_id=$1', [e.id])).rows[0].n); if (sum + bytes.length > 512 * 1024 ** 2)
    throw new WholeError(413, 'work_quota'); await c.query('INSERT INTO reader_test_assets(version_id,bytes) VALUES($1,$2)', [version, bytes]); await c.query("UPDATE reader_pages SET status='READY',asset_key=id::text,version_id=$2,sha256=$3,bytes=$4,width=$5,height=$6,mime=$7 WHERE id=$1", [p.id, version, sha, bytes.length, metadata.width, metadata.height, metadata.mime]); await c.query('UPDATE reader_editions SET revision=revision+1 WHERE id=$1', [e.id]); return snapshot(c, e.id, actor.userId); }); }
export async function image(actor: InvitationActor, pageId: string, preview: boolean) { if(isStagingFixture()){return transaction(actor,preview,async c=>{const p=(await c.query("SELECT p.*,e.comic_id,e.state FROM reader_pages p JOIN reader_editions e ON e.id=p.edition_id WHERE p.id=$1 AND p.status='READY'",[uuid(pageId)])).rows[0];if(!p)throw new WholeError(404,'not_found');const b=await book(c,p.comic_id,actor,preview);if(p.state!=='PUBLISHED'||b.published_reader_edition_id!==p.edition_id)throw new WholeError(404,'not_found');return{bytes:await stagingFixture(p.asset_key,p.sha256),mime:'image/webp'};});}localAdapter(); return transaction(actor, preview, async (c) => { const p = (await c.query('SELECT p.*,e.comic_id,e.state,a.bytes AS content FROM reader_pages p JOIN reader_editions e ON e.id=p.edition_id JOIN reader_test_assets a ON a.version_id::text=p.version_id WHERE p.id=$1 AND p.status=\'READY\'', [uuid(pageId)])).rows[0]; if (!p)
    throw new WholeError(404, 'not_found'); const b = await book(c, p.comic_id, actor, preview); if (!preview && (p.state !== 'PUBLISHED' || b.published_reader_edition_id !== p.edition_id))
    throw new WholeError(404, 'not_found'); return { bytes: p.content as Buffer, mime: p.mime as string }; }); }
/** Shared publication fence; readers serialize only on their own progress row.
 * Last 256 ACKs are retained. Earlier retries fail CAS closed, never reapply. */
export async function event(actor: InvitationActor, input: Record<string, unknown>) {
 return transaction(actor, false, async c => {
    const id = uuid(input.editionId), eventId = uuid(input.eventId);
    const e = (await c.query('SELECT id,comic_id,state FROM reader_editions WHERE id=$1 FOR SHARE',[id])).rows[0];
    if (!e) throw new WholeError(404,'not_found');
    // Fence both withdrawal and pointer changes until COMMIT. No manage bypass.
    const b = (await c.query("SELECT c.id,s.published_reader_edition_id FROM comics c JOIN comic_reading_settings s ON s.comic_id=c.id WHERE c.id=$1 AND (c.visibility='SHARED' OR c.owner_user_id=$2) AND c.publication_status='PUBLISHED' AND s.mode='WHOLE' FOR SHARE OF c,s",[e.comic_id,actor.userId])).rows[0];
    if (!b) throw new WholeError(404,'not_found');
    if(e.state!=='PUBLISHED'||b.published_reader_edition_id!==id) throw new WholeError(409,'edition_changed');
    if(!(await c.query('SELECT 1 FROM user_comics WHERE user_id=$1 AND comic_id=$2 AND in_library=true FOR SHARE',[actor.userId,e.comic_id])).rowCount) throw new WholeError(409,'add_to_library');
    await c.query('INSERT INTO reader_progress(user_id,edition_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[actor.userId,id]);
    const s=(await c.query('SELECT *,clock_timestamp() AS server_now FROM reader_progress WHERE user_id=$1 AND edition_id=$2 FOR UPDATE',[actor.userId,id])).rows[0];
    const fingerprint=hash(JSON.stringify(input));
    const old=(await c.query('SELECT payload_sha,result FROM reader_event_receipts WHERE user_id=$1 AND edition_id=$2 AND event_id=$3',[actor.userId,id,eventId])).rows[0];
    if(old){if(old.payload_sha!==fingerprint)throw new WholeError(409,'idempotency_conflict');return old.result;}
    if(s.revision!==integer(input.revision))throw new WholeError(409,'revision_conflict');
    const freshWindow=+new Date(s.server_now)-+new Date(s.event_window_at)>=60000;
    if(!freshWindow&&s.event_count>=60)throw new WholeError(429,'event_rate_limit');
    let completed=s.completed;
    if(input.type==='CURSOR'||input.type==='BOUNDARY'){
        const pageId=uuid(input.pageId);
        const p=(await c.query('SELECT position FROM reader_pages WHERE edition_id=$1 AND id=$2',[id,pageId])).rows[0];
        if(!p)throw new WholeError(400,'invalid_page');
        if(input.type==='CURSOR'){
            if(typeof input.offset!=='number'||!Number.isFinite(input.offset)||input.offset<0||input.offset>1||!['vertical','single'].includes(String(input.mode)))throw new WholeError(400,'invalid_cursor');
            await c.query('INSERT INTO reader_cursors(user_id,edition_id,page_id,page_offset,mode) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,edition_id) DO UPDATE SET page_id=$3,page_offset=$4,mode=$5',[actor.userId,id,pageId,input.offset,input.mode]);
        }else{
            if(input.topSeen!==true||input.bottomSeen!==true||typeof input.visibleMs!=='number'||!Number.isFinite(input.visibleMs)||input.visibleMs<1000||input.visibleMs>60000)throw new WholeError(400,'invalid_boundary');
            if(p.position===completed+1)completed=p.position;
        }
    }else if(input.type==='RESET'||input.type==='MARK_ALL'){
        if(input.confirmed!==true)throw new WholeError(400,'confirmation_required');
        completed=input.type==='RESET'?0:Number((await c.query('SELECT count(*) n FROM reader_pages WHERE edition_id=$1',[id])).rows[0].n);
        if(input.type==='RESET')await c.query('DELETE FROM reader_cursors WHERE user_id=$1 AND edition_id=$2',[actor.userId,id]);
    }else throw new WholeError(400,'invalid_event');
    await c.query('UPDATE reader_progress SET completed=$3,revision=revision+1,updated_at=clock_timestamp(),event_count=CASE WHEN $4 THEN 1 ELSE event_count+1 END,event_window_at=CASE WHEN $4 THEN clock_timestamp() ELSE event_window_at END WHERE user_id=$1 AND edition_id=$2',[actor.userId,id,completed,freshWindow]);
    const out=(await c.query('SELECT p.completed,p.revision,c.page_id,coalesce(c.page_offset,0) page_offset,coalesce(c.mode,$3) mode FROM reader_progress p LEFT JOIN reader_cursors c USING(user_id,edition_id) WHERE p.user_id=$1 AND p.edition_id=$2',[actor.userId,id,'vertical'])).rows[0];
    await c.query('INSERT INTO reader_event_receipts(user_id,edition_id,event_id,payload_sha,result) VALUES($1,$2,$3,$4,$5)',[actor.userId,id,eventId,fingerprint,JSON.stringify(out)]);
    await c.query('DELETE FROM reader_event_receipts WHERE user_id=$1 AND edition_id=$2 AND event_id IN (SELECT event_id FROM reader_event_receipts WHERE user_id=$1 AND edition_id=$2 ORDER BY created_at DESC,event_id DESC OFFSET 256)',[actor.userId,id]);
    return out;
 });
}

export async function imageMetadata(actor:InvitationActor,pageId:string,preview:boolean){if(!isStagingFixture())localAdapter();return transaction(actor,preview,async c=>{const p=(await c.query("SELECT p.edition_id,p.sha256,e.comic_id,e.state FROM reader_pages p JOIN reader_editions e ON e.id=p.edition_id WHERE p.id=$1 AND p.status='READY'",[uuid(pageId)])).rows[0];if(!p)throw new WholeError(404,'not_found');const b=await book(c,p.comic_id,actor,preview);if(!preview&&(p.state!=='PUBLISHED'||b.published_reader_edition_id!==p.edition_id))throw new WholeError(404,'not_found');return p.sha256 as string;});}
