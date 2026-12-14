import { annotationsEnabled } from "./annotations-service";
import 'server-only';
import {isStagingFixture,stagingFixture} from './staging-fixture';
import {resolveSubject,chapterNavigation} from './subjects';
import {canonicalLock,canonicalRevision,canonicalState,prepareProgress,recordCanonical} from './canonical';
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
import { createLocalReaderStorage, LOCAL_READER_STORAGE, localPageRef, putReaderPage, readReaderPage, requireLegacyPage, signedPageProvider, signReaderPage } from './asset-storage';
import { StorageError } from '../storage/contracts';
import { remoteReadEnabled, remoteReadRegistry } from './remote-read';
export { remoteReadEnabled } from './remote-read';
// The only SQL bytea adapter is still restricted to the disposable test DB.
function localStorage(c: PoolClient) {
    localAdapter();
    return createLocalReaderStorage({
        async insert(version, bytes) { await c.query('INSERT INTO reader_test_assets(version_id,bytes) VALUES($1,$2)', [version, bytes]); },
        async read(version, expectedBytes) {
            const row = (await c.query('SELECT bytes FROM reader_test_assets WHERE version_id=$1::uuid AND octet_length(bytes)=$2', [version, expectedBytes])).rows[0];
            return row?.bytes as Buffer | undefined;
        },
    });
}
async function storageOperation<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
        if (error instanceof StorageError) throw new WholeError(error.code === 'not_found' ? 404 : 503, 'storage_unavailable');
        throw error;
    }
}
export { enabled, requireReader, localAdapter } from './config';
const uuid = (x: unknown) => { if (typeof x !== 'string' || !x.match(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i))
    throw new WholeError(400, 'invalid_id'); return x; };
const integer = (x: unknown) => { if (!Number.isSafeInteger(x) || Number(x) < 0)
    throw new WholeError(400, 'invalid_number'); return Number(x); };
async function transaction<T>(actor: InvitationActor, admin: boolean, fn: (c: PoolClient) => Promise<T>) { requireReader(); const c = await pool.connect(); try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('reader.writer','v2',true)");
    await c.query('SELECT pg_advisory_xact_lock'+(admin?'':'_shared')+'($1)',[SHARED_CATALOG_ADVISORY_LOCK]);
    const u = (await c.query('SELECT id,role,is_active AS "isActive",email_verified_at AS "emailVerifiedAt",verification_required_at AS "verificationRequiredAt" FROM users WHERE id=$1 FOR SHARE', [actor.userId])).rows[0];
    if (!u || !canUseFullAccountSession(u) || !(await c.query('SELECT 1 FROM sessions WHERE id=$1 AND user_id=$2 AND expires_at>clock_timestamp() FOR SHARE', [actor.sessionId, actor.userId])).rowCount)
        throw new WholeError(401, 'unauthorized');
    if (admin && !hasPermission(u.role, 'EDIT_SHARED_CATALOG'))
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
const book=resolveSubject;
async function locked(c: PoolClient, id: string) { const e = (await c.query('SELECT * FROM reader_editions WHERE id=$1 FOR UPDATE', [uuid(id)])).rows[0]; if (!e)
    throw new WholeError(404, 'not_found'); return e; }
async function snapshot(c: PoolClient, id: string, userId: number) { const e = (await c.query('SELECT * FROM reader_editions WHERE id=$1', [id])).rows[0]; const pages = (await c.query('SELECT id,position,filename,status,width,height,bytes,mime,version_id FROM reader_pages WHERE edition_id=$1 ORDER BY position', [id])).rows; const progress = (await c.query('SELECT p.completed,p.revision,c.page_id,c.page_offset,c.mode,(c.page_id IS NOT NULL) AS has_cursor FROM reader_progress p LEFT JOIN reader_cursors c USING(user_id,edition_id) WHERE p.user_id=$1 AND p.edition_id=$2', [userId, id])).rows[0] ?? { completed: 0, revision: 0, page_id: pages[0]?.id, page_offset: 0, has_cursor:false, mode: 'vertical' }; return { edition: e, pages, progress }; }
export async function read(actor:InvitationActor,comicId:number,previewId?:string,chapterId?:number){return transaction(actor,!!previewId,async c=>{
 const b=await book(c,comicId,actor,!!previewId,chapterId),id=previewId?uuid(previewId):b.published_reader_edition_id;
 if(!id)throw new WholeError(404,'not_published');
 const e=(await c.query('SELECT * FROM reader_editions WHERE id=$1 AND comic_id=$2 AND chapter_id IS NOT DISTINCT FROM $3',[id,comicId,b.chapter_id])).rows[0];
 if(!e||(!previewId&&e.state!=='PUBLISHED'))throw new WholeError(404,'not_found');
 const canSave=!previewId&&!!await canonicalLock(c,actor.userId,b);
 const state=previewId?{alreadyRead:false,legacyPages:0,canonicalRevision:'0'}:canSave?await prepareProgress(c,actor.userId,b,e):{...await canonicalState(c,actor.userId,b),canonicalRevision:await canonicalRevision(c,actor.userId,b.id)};
 if(!previewId&&!canSave&&b.chapter_id==null&&state.legacyPages>0&&!e.legacy_page_map){
  const prior=(await c.query('SELECT * FROM reader_progress WHERE user_id=$1 AND edition_id=$2',[actor.userId,id])).rows[0];
  if(!prior||prior.baseline_revision==null||!(prior.completed>=state.legacyPages||(prior.baseline_origin==='OBSERVED'&&String(prior.baseline_revision)!=='0')))throw new WholeError(409,'legacy_pagination_mapping_required');
 }
 let resumeNotice:string|null=null;
 if(canSave&&!(await c.query('SELECT 1 FROM reader_cursors WHERE user_id=$1 AND edition_id=$2',[actor.userId,id])).rowCount){
  const last=(await c.query(`SELECT cur.page_offset,cur.mode,cur.updated_at,op.logical_page_id,op.sha256,prev.completed,prev.baseline_revision FROM reader_cursors cur JOIN reader_editions oe ON oe.id=cur.edition_id JOIN reader_pages op ON op.id=cur.page_id LEFT JOIN reader_progress prev ON prev.user_id=cur.user_id AND prev.edition_id=cur.edition_id
   WHERE cur.user_id=$1 AND oe.comic_id=$2 AND oe.chapter_id IS NOT DISTINCT FROM $3 AND oe.id<>$4 ORDER BY cur.updated_at DESC,cur.edition_id LIMIT 1`,[actor.userId,comicId,b.chapter_id,id])).rows[0];
  const mapping=e.legacy_page_map as {pageIds?:string[]}|null;
  const declared=b.chapter_id==null&&mapping?.pageIds?.length?(await c.query('SELECT updated_at FROM whole_comic_progress WHERE user_id=$1 AND comic_id=$2',[actor.userId,comicId])).rows[0]:null;
  const preferDeclared=declared&&(!last||(last.baseline_revision===null&&last.completed!==state.legacyPages)||declared.updated_at.getTime()>=last.updated_at.getTime());
  if(last&&!preferDeclared){
   const same=(await c.query('SELECT id FROM reader_pages WHERE edition_id=$1 AND logical_page_id=$2 AND sha256=$3',[id,last.logical_page_id,last.sha256])).rows[0];
   if(same)await c.query('INSERT INTO reader_cursors(user_id,edition_id,page_id,page_offset,mode) VALUES($1,$2,$3,$4,$5)',[actor.userId,id,same.id,last.page_offset,last.mode]);
   else resumeNotice='Страница сохранённой позиции заменена или удалена. Открыто начало новой редакции; исторические отметки сохранены.';
  }else if(declared&&mapping?.pageIds?.length){
   const page=mapping.pageIds[Math.min(state.legacyPages,mapping.pageIds.length-1)];
   await c.query("INSERT INTO reader_cursors(user_id,edition_id,page_id,page_offset,mode) VALUES($1,$2,$3,0,'single')",[actor.userId,id,page]);
  }else if(state.legacyPages>0)resumeNotice='Исторический прогресс сохранён. Точная позиция в читалке ещё не была сохранена.';
 }
 const snap=await snapshot(c,id,actor.userId);if(!previewId)delete snap.edition.legacy_page_map;else snap.progress={completed:0,revision:0,page_id:snap.pages[0]?.id,page_offset:0,mode:'vertical'};
 const preference=(await c.query('SELECT uc.prompt_chapter_rating,r.rating FROM user_comics uc LEFT JOIN user_chapter_reads r ON r.user_id=uc.user_id AND r.chapter_id=$3 WHERE uc.user_id=$1 AND uc.comic_id=$2',[actor.userId,comicId,b.chapter_id])).rows[0];
 return {annotationsEnabled:annotationsEnabled(),ratingPromptEnabled:preference?.prompt_chapter_rating??true,chapterRating:preference?.rating??null,chapterLabel:b.chapter_id?{id:b.chapter_id,title:b.chapter_plain_title,displayCode:b.chapter_display_code??''}:null,resumeNotice,title:b.title,slug:b.slug,chapterId:b.chapter_id,chapterTitle:b.chapter_title,volumeTitle:b.volume_title,tocHref:`/comics/${b.slug}#${b.chapter_id?'chapter-'+b.chapter_id:'chapters'}`,navigation:await chapterNavigation(c,b,actor.userId),canSave,...snap,...state,preview:!!previewId};
});}
export async function editions(actor:InvitationActor,comicId:number,chapterId?:number){return transaction(actor,true,async c=>{const b=await book(c,comicId,actor,true,chapterId);return(await c.query('SELECT * FROM reader_editions WHERE comic_id=$1 AND chapter_id IS NOT DISTINCT FROM $2 ORDER BY created_at DESC',[comicId,b.chapter_id])).rows;});}
export async function create(actor: InvitationActor, input: Record<string, unknown>) { return transaction(actor, true, async (c) => { const comicId = integer(input.comicId), requestId = uuid(input.requestId); const b=await book(c,comicId,actor,true,input.chapterId==null?undefined:integer(input.chapterId)); if (!Array.isArray(input.names) || !input.names.length || input.names.length > 500 || input.names.some(x => typeof x !== 'string' || !x.length || x.length > 200 || /[\\/\x00]/.test(x)))
    throw new WholeError(400, 'invalid_files'); const names = [...input.names] as string[]; names.sort((a, b) => a.localeCompare(b, 'ru', { numeric: true })); const fingerprint = hash(JSON.stringify({ comicId, chapterId:b.chapter_id,names })); await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [actor.userId + requestId]); const old = (await c.query('SELECT * FROM reader_upload_sessions WHERE user_id=$1 AND request_id=$2', [actor.userId, requestId])).rows[0]; if (old) {
    if (old.request_sha !== fingerprint)
        throw new WholeError(409, 'idempotency_conflict');
    return snapshot(c, old.edition_id, actor.userId);
} const id = randomUUID(); await c.query('INSERT INTO reader_editions(id,comic_id,created_by,chapter_id) VALUES($1,$2,$3,$4)', [id, comicId, actor.userId,b.chapter_id]); for (let i = 0; i < names.length; i++)
    await c.query('INSERT INTO reader_pages(id,edition_id,position,filename) VALUES($1,$2,$3,$4)', [randomUUID(), id, i + 1, names[i]]); await c.query('INSERT INTO reader_upload_sessions(id,edition_id,user_id,request_id,request_sha) VALUES($1,$2,$3,$4,$5)', [randomUUID(), id, actor.userId, requestId, fingerprint]); return snapshot(c, id, actor.userId); }); }
export async function mutate(actor: InvitationActor, input: Record<string, unknown>) { return transaction(actor, true, async (c) => { const e = await locked(c, String(input.editionId)); const b=await book(c,e.comic_id,actor,true,e.chapter_id); if(input.action==='clone'){
 const requestId=uuid(input.requestId),fingerprint=hash(JSON.stringify({clone:e.id}));
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[actor.userId+requestId]);
 const prior=(await c.query('SELECT * FROM reader_upload_sessions WHERE user_id=$1 AND request_id=$2',[actor.userId,requestId])).rows[0];
 if(prior){if(prior.request_sha!==fingerprint)throw new WholeError(409,'idempotency_conflict');return snapshot(c,prior.edition_id,actor.userId);}
 if(e.state==='DRAFT')throw new WholeError(409,'published_source_required');
 const id=randomUUID();await c.query('INSERT INTO reader_editions(id,comic_id,chapter_id,created_by) VALUES($1,$2,$3,$4)',[id,e.comic_id,e.chapter_id,actor.userId]);
 await c.query('INSERT INTO reader_pages(id,edition_id,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime,logical_page_id,storage_id,thumbnail_key,thumbnail_version_id,thumbnail_sha256,thumbnail_bytes) SELECT gen_random_uuid(),$1,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime,logical_page_id,storage_id,thumbnail_key,thumbnail_version_id,thumbnail_sha256,thumbnail_bytes FROM reader_pages WHERE edition_id=$2',[id,e.id]);
 await c.query('INSERT INTO reader_upload_sessions(id,edition_id,user_id,request_id,request_sha) VALUES($1,$2,$3,$4,$5)',[randomUUID(),id,actor.userId,requestId,fingerprint]);return snapshot(c,id,actor.userId);
 } if(input.action==='retire'){if(e.state==='RETIRED'&&e.revision===integer(input.revision)+1)return snapshot(c,e.id,actor.userId);if(e.state!=='PUBLISHED'||e.revision!==integer(input.revision))throw new WholeError(409,'revision_conflict');await c.query("UPDATE reader_editions SET state='RETIRED',revision=revision+1 WHERE id=$1",[e.id]);await c.query(b.chapter_id?'UPDATE chapters SET published_reader_edition_id=NULL WHERE id=$1 AND published_reader_edition_id=$2':'UPDATE comic_reading_settings SET published_reader_edition_id=NULL WHERE comic_id=$1 AND published_reader_edition_id=$2',[b.chapter_id??e.comic_id,e.id]);return snapshot(c,e.id,actor.userId);}if (input.action === 'publish' && e.state === 'PUBLISHED') {
    if (input.manifestRevision !== e.revision - 1)
        throw new WholeError(409, 'revision_conflict');
    return snapshot(c, e.id, actor.userId);
} if (e.state !== 'DRAFT' || e.revision !== integer(input.revision))
    throw new WholeError(409, 'revision_conflict'); if(input.action==='replace'){
 const result=await c.query("UPDATE reader_pages SET status='PENDING',storage_id=NULL,thumbnail_key=NULL,thumbnail_version_id=NULL,thumbnail_sha256=NULL,thumbnail_bytes=NULL,asset_key=NULL,version_id=NULL,sha256=NULL,bytes=NULL,width=NULL,height=NULL,mime=NULL,logical_page_id=gen_random_uuid() WHERE id=$1 AND edition_id=$2 RETURNING id",[uuid(input.pageId),e.id]);
 if(!result.rowCount)throw new WholeError(404,'not_found');await c.query('UPDATE reader_editions SET revision=revision+1 WHERE id=$1',[e.id]);
 }else if (input.action === 'reorder') {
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
    const pages = (await c.query('SELECT id,position,status,logical_page_id,asset_key,version_id,sha256,bytes,width,height,mime FROM reader_pages WHERE edition_id=$1 ORDER BY position', [e.id])).rows;
    if (!pages.length || pages.some((p, i) => p.status !== 'READY' || p.position !== i + 1))
        throw new WholeError(409, 'incomplete');
    // This phase does not activate external objects. Keep the existing manifest format.
    if ((await c.query('SELECT 1 FROM reader_pages WHERE edition_id=$1 AND storage_id IS NOT NULL LIMIT 1',[e.id])).rowCount) throw new WholeError(503,'storage_unavailable');
    let mapping=null;
    if(b.chapter_id==null){
     if(b.total_pages!==pages.length)throw new WholeError(409,'pagination_length_conflict');
     const historical=Number((await c.query('SELECT coalesce(max(pages),0) n FROM whole_comic_progress WHERE comic_id=$1',[e.comic_id])).rows[0].n);
     if(input.legacyMapping!=null){const m=input.legacyMapping as {pageIds?:unknown;evidence?:unknown};
      if(!Array.isArray(m.pageIds)||m.pageIds.length!==pages.length||m.pageIds.some((id,i)=>id!==pages[i].id)||typeof m.evidence!=='string'||m.evidence.trim().length<20||m.evidence.length>2000)throw new WholeError(400,'invalid_pagination_mapping');
      mapping={pageIds:m.pageIds,evidence:m.evidence.trim(),approvedBy:actor.userId,approvedAt:new Date().toISOString(),manifestSha:hash(JSON.stringify(pages))};
     }else if(historical>0)throw new WholeError(409,'legacy_pagination_mapping_required');
    }
    await c.query("UPDATE reader_editions SET state='PUBLISHED',revision=revision+1,manifest_sha=$2,legacy_page_map=$3 WHERE id=$1",[e.id,hash(JSON.stringify(pages)),mapping]);
    await c.query(b.chapter_id?'UPDATE chapters SET published_reader_edition_id=$1 WHERE id=$2':'UPDATE comic_reading_settings SET published_reader_edition_id=$1 WHERE comic_id=$2',[e.id,b.chapter_id??e.comic_id]);
}
else
    throw new WholeError(400, 'invalid_action'); return snapshot(c, e.id, actor.userId); }); }
export async function upload(actor: InvitationActor, pageId: string, bytes: Buffer, metadata: {
    width: number;
    height: number;
    mime: string;
}) { localAdapter(); return transaction(actor, true, async (c) => { let p = (await c.query('SELECT * FROM reader_pages WHERE id=$1', [uuid(pageId)])).rows[0]; if (!p)
    throw new WholeError(404, 'not_found'); const e = await locked(c, p.edition_id); p = (await c.query('SELECT * FROM reader_pages WHERE id=$1 FOR UPDATE', [p.id])).rows[0]; await book(c,e.comic_id,actor,true,e.chapter_id); if (e.state !== 'DRAFT')
    throw new WholeError(409, 'immutable'); if (!(await c.query('SELECT 1 FROM reader_upload_sessions WHERE edition_id=$1 AND user_id=$2 AND expires_at>now()', [e.id, actor.userId])).rowCount)
    throw new WholeError(403, 'session_expired'); const sha = hash(bytes); if (p.status === 'READY') {
    await storageOperation(async () => requireLegacyPage(p));
    if (p.sha256 !== sha)
        throw new WholeError(409, 'different_file');
    return snapshot(c, e.id, actor.userId);
} const sum = Number((await c.query('SELECT coalesce(sum(bytes),0) n FROM reader_pages WHERE edition_id=$1', [e.id])).rows[0].n); if (sum + bytes.length > 512 * 1024 ** 2)
    throw new WholeError(413, 'work_quota'); const ref = await storageOperation(() => putReaderPage(localStorage(c), LOCAL_READER_STORAGE, p.id, bytes, metadata.mime)); await c.query("UPDATE reader_pages SET status='READY',storage_id=NULL,asset_key=$8,version_id=$2,sha256=$3,bytes=$4,width=$5,height=$6,mime=$7 WHERE id=$1", [p.id, ref.versionId, ref.sha256, ref.bytes, metadata.width, metadata.height, ref.contentType, ref.key]); await c.query('UPDATE reader_editions SET revision=revision+1 WHERE id=$1', [e.id]); return snapshot(c, e.id, actor.userId); }); }
export async function image(actor: InvitationActor, pageId: string, preview: boolean) { if(isStagingFixture()){return transaction(actor,preview,async c=>{const p=(await c.query("SELECT p.*,e.comic_id,e.chapter_id,e.state FROM reader_pages p JOIN reader_editions e ON e.id=p.edition_id WHERE p.id=$1 AND p.status='READY'",[uuid(pageId)])).rows[0];if(!p)throw new WholeError(404,'not_found');const b=await book(c,p.comic_id,actor,preview,p.chapter_id);if(p.state!=='PUBLISHED'||b.published_reader_edition_id!==p.edition_id)throw new WholeError(404,'not_found');await storageOperation(async () => requireLegacyPage(p));return{bytes:await stagingFixture(p.asset_key,p.sha256),mime:'image/webp'};});}localAdapter(); return transaction(actor, preview, async (c) => { const p = (await c.query('SELECT p.*,e.comic_id,e.chapter_id,e.state FROM reader_pages p JOIN reader_editions e ON e.id=p.edition_id WHERE p.id=$1 AND p.status=\'READY\'', [uuid(pageId)])).rows[0]; if (!p)
    throw new WholeError(404, 'not_found'); const b = await book(c,p.comic_id,actor,preview,p.chapter_id); if (!preview && (p.state !== 'PUBLISHED' || b.published_reader_edition_id !== p.edition_id))
    throw new WholeError(404, 'not_found'); return storageOperation(() => readReaderPage(localStorage(c), localPageRef(p))); }); }
/** Shared publication fence; readers serialize only on their own progress row.
 * Last 256 ACKs are retained. Earlier retries fail CAS closed, never reapply. */
export async function event(actor: InvitationActor, input: Record<string, unknown>) {
 return transaction(actor, false, async c => {
    const id = uuid(input.editionId), eventId = uuid(input.eventId);
    const e = (await c.query('SELECT id,comic_id,chapter_id,state FROM reader_editions WHERE id=$1 FOR SHARE',[id])).rows[0];
    if (!e) throw new WholeError(404,'not_found');
    const b=await book(c,e.comic_id,actor,false,e.chapter_id);
    if(e.state!=='PUBLISHED'||b.published_reader_edition_id!==id)throw new WholeError(409,'edition_changed');
    if(!await canonicalLock(c,actor.userId,b))throw new WholeError(409,'add_to_library');
    const fence=await canonicalRevision(c,actor.userId,b.id);
    const s=(await c.query('SELECT *,clock_timestamp() AS server_now FROM reader_progress WHERE user_id=$1 AND edition_id=$2 FOR UPDATE',[actor.userId,id])).rows[0];
    if(!s||s.baseline_revision==null)throw new WholeError(409,'canonical_changed');
    const fingerprint=hash(JSON.stringify(input));
    const old=(await c.query('SELECT payload_sha,result FROM reader_event_receipts WHERE user_id=$1 AND edition_id=$2 AND event_id=$3',[actor.userId,id,eventId])).rows[0];
    if(old){if(old.payload_sha!==fingerprint)throw new WholeError(409,'idempotency_conflict');if(old.result.canonicalRevision!==fence)throw new WholeError(409,'canonical_changed');return old.result;}
    if(input.canonicalRevision!==fence)throw new WholeError(409,'canonical_changed');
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
            await c.query('INSERT INTO reader_cursors(user_id,edition_id,page_id,page_offset,mode) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,edition_id) DO UPDATE SET page_id=$3,page_offset=$4,mode=$5,updated_at=clock_timestamp()',[actor.userId,id,pageId,input.offset,input.mode]);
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
    if(input.type==='CURSOR'||input.type==='BOUNDARY')await c.query("UPDATE user_comics SET status=CASE WHEN status='WANT_TO_READ' THEN 'READING' ELSE status END,started_at=coalesce(started_at,clock_timestamp()),updated_at=clock_timestamp() WHERE user_id=$1 AND comic_id=$2",[actor.userId,b.id]);
    if(input.type==='BOUNDARY'||input.type==='MARK_ALL')await recordCanonical(c,actor.userId,b,completed,Number((await c.query('SELECT count(*) n FROM reader_pages WHERE edition_id=$1',[id])).rows[0].n));
    const state={...await canonicalState(c,actor.userId,b),canonicalRevision:await canonicalRevision(c,actor.userId,b.id)};
    const out=(await c.query('SELECT p.completed,p.revision,c.page_id,coalesce(c.page_offset,0) page_offset,coalesce(c.mode,$3) mode FROM reader_progress p LEFT JOIN reader_cursors c USING(user_id,edition_id) WHERE p.user_id=$1 AND p.edition_id=$2',[actor.userId,id,'vertical'])).rows[0];
    await c.query('UPDATE reader_progress SET baseline_revision=$3 WHERE user_id=$1 AND edition_id=$2',[actor.userId,id,state.canonicalRevision]);
    Object.assign(out,state);
    await c.query('INSERT INTO reader_event_receipts(user_id,edition_id,event_id,payload_sha,result) VALUES($1,$2,$3,$4,$5)',[actor.userId,id,eventId,fingerprint,JSON.stringify(out)]);
    await c.query('DELETE FROM reader_event_receipts WHERE user_id=$1 AND edition_id=$2 AND event_id IN (SELECT event_id FROM reader_event_receipts WHERE user_id=$1 AND edition_id=$2 ORDER BY created_at DESC,event_id DESC OFFSET 256)',[actor.userId,id]);
    return out;
 });
}

export async function imageMetadata(actor:InvitationActor,pageId:string,preview:boolean){if(!isStagingFixture())localAdapter();return transaction(actor,preview,async c=>{const p=(await c.query("SELECT p.edition_id,p.sha256,p.storage_id,p.asset_key,e.comic_id,e.chapter_id,e.state FROM reader_pages p JOIN reader_editions e ON e.id=p.edition_id WHERE p.id=$1 AND p.status='READY'",[uuid(pageId)])).rows[0];if(!p)throw new WholeError(404,'not_found');const b=await book(c,p.comic_id,actor,preview,p.chapter_id);if(!preview&&(p.state!=='PUBLISHED'||b.published_reader_edition_id!==p.edition_id))throw new WholeError(404,'not_found');await storageOperation(async () => requireLegacyPage(p));return p.sha256 as string;});}

// Only the explicitly isolated remote-read staging mode may issue signed grants.
// Both HEAD and GET reauthorize, using the same subject/publication fence.
async function remoteImageAccess<T>(actor: InvitationActor, pageId: string, preview: boolean,
    fn: (row: import('./asset-storage').ReaderThumbnailRow, registry: import('../storage/registry').StorageRegistry) => Promise<T>) {
    if (!remoteReadEnabled()) throw new WholeError(404, 'not_found');
    return transaction(actor, preview, async c => {
        const p = (await c.query("SELECT p.*,e.comic_id,e.chapter_id,e.state FROM reader_pages p JOIN reader_editions e ON e.id=p.edition_id WHERE p.id=$1 AND p.status='READY'", [uuid(pageId)])).rows[0];
        if (!p) throw new WholeError(404, 'not_found');
        const b = await book(c,p.comic_id,actor,preview,p.chapter_id);
        if (!preview && (p.state !== 'PUBLISHED' || b.published_reader_edition_id !== p.edition_id)) throw new WholeError(404, 'not_found');
        return storageOperation(() => fn(p, remoteReadRegistry()));
    });
}
export function remoteImageMetadata(actor: InvitationActor, pageId: string, preview: boolean, thumbnail: boolean) {
    return remoteImageAccess(actor,pageId,preview,async (p,registry) => signedPageProvider(registry,p,thumbnail).ref.sha256);
}
export function remoteImageGrant(actor: InvitationActor, pageId: string, preview: boolean, thumbnail: boolean) {
    return remoteImageAccess(actor,pageId,preview,(p,registry) => signReaderPage(registry,p,thumbnail));
}
