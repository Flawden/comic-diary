import {ACCOUNT_AUTHORITY_ADVISORY_LOCK} from '@/modules/auth/account-administration';
import {achievementDecorations} from '@/modules/cosmetics/service';
import 'server-only';
import {pool} from '@/db';
import type {PoolClient} from 'pg';
import {withPersonalActor,personalEnabled} from '@/modules/personal/service';
import {AppearanceError,revisionValue,strictObject} from '@/modules/appearance/policy';
import {readingStreak} from '@/modules/personal/policy';
import {definitionInput,qualifies,awardValue,type Award,type Definition,type Facts} from './policy';
type Actor={userId:number;sessionId:number};
export const achievementsEnabled=()=>personalEnabled()&&process.env.ACHIEVEMENTS_ENABLED==='true';
function id(v:unknown){if(typeof v!=='number'||!Number.isSafeInteger(v)||v<1)throw new AppearanceError(400,'invalid_id');return v;}
async function transaction<T>(who:Actor,admin:boolean,run:(c:PoolClient)=>Promise<T>){if(!achievementsEnabled())throw new AppearanceError(404,'not_found');return withPersonalActor(who,async c=>{if(admin&&(await c.query('SELECT role FROM users WHERE id=$1',[who.userId])).rows[0]?.role!=='ADMIN')throw new AppearanceError(403,'forbidden');return run(c);});}
async function facts(c:Pick<PoolClient,'query'>,userId:number):Promise<Facts>{
 const r=(await c.query(`SELECT
 (SELECT count(*)::int FROM user_chapter_reads r JOIN chapters h ON h.id=r.chapter_id JOIN comics b ON b.id=h.comic_id WHERE r.user_id=$1 AND h.status='RELEASED' AND (b.visibility='SHARED' OR b.owner_user_id=$1)) AS chapters,
 ARRAY(SELECT uc.comic_id FROM user_comics uc JOIN comics b ON b.id=uc.comic_id WHERE uc.user_id=$1 AND uc.status='COMPLETED' AND (b.visibility='SHARED' OR b.owner_user_id=$1)) AS books,
 ARRAY(SELECT DISTINCT (r.read_at AT TIME ZONE 'Europe/Moscow')::date::text FROM user_chapter_reads r JOIN chapters h ON h.id=r.chapter_id JOIN comics b ON b.id=h.comic_id WHERE r.user_id=$1 AND r.read_at<=clock_timestamp() AND (b.visibility='SHARED' OR b.owner_user_id=$1)) AS days,
 (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date::text AS today`,[userId])).rows[0];
 return {chapters:r.chapters,works:r.books.length,completedBooks:r.books,streak:readingStreak(r.days,r.today).best};
}
async function log(c:PoolClient,achievementId:number,actor:number|null,target:number|null,action:string,reason=''){await c.query('INSERT INTO achievement_events(achievement_id,actor_user_id,target_user_id,action,reason) VALUES($1,$2,$3,$4,$5)',[achievementId,actor,target,action,reason]);}
export async function adminAchievements(who:Actor){return transaction(who,true,async c=>({
 definitions:(await c.query("SELECT d.*,count(g.user_id) FILTER(WHERE g.revoked_at IS NULL)::int AS active_grants FROM achievement_definitions d LEFT JOIN achievement_grants g ON g.achievement_id=d.id GROUP BY d.id ORDER BY d.id LIMIT 200")).rows as (Definition&{active_grants:number})[],
 books:(await c.query("SELECT id,title FROM comics WHERE visibility='SHARED' AND publication_status='PUBLISHED' ORDER BY title,id LIMIT 500")).rows as {id:number;title:string}[],
 events:(await c.query('SELECT id,achievement_id,actor_user_id,target_user_id,action,reason,created_at FROM achievement_events ORDER BY id DESC LIMIT 100')).rows,
}));}
export async function mutateAchievement(who:Actor,input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new AppearanceError(400,'invalid_request');const v=input as Record<string,unknown>;
 return transaction(who,true,async c=>{
 if(v.action==='create'||v.action==='save'){
 strictObject(v,v.action==='create'?['action','requestId','definition']:['action','id','revision','definition']);const d=definitionInput(strictObject(v.definition,['title','description','icon','rule','threshold','comic_id']));
 if(d.comic_id!==null&&!(await c.query("SELECT id FROM comics WHERE id=$1 AND visibility='SHARED' AND publication_status='PUBLISHED' FOR SHARE",[d.comic_id])).rowCount)throw new AppearanceError(400,'invalid_book');
 if(v.action==='create'){
 if(typeof v.requestId!=='string'||!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(v.requestId))throw new AppearanceError(400,'invalid_request_id');
 const prior=(await c.query('SELECT * FROM achievement_definitions WHERE request_id=$1',[v.requestId])).rows[0];if(prior){if(Object.keys(d).some(k=>prior[k]!==d[k as keyof typeof d]))throw new AppearanceError(409,'idempotency_conflict');return prior;}
 if(Number((await c.query('SELECT count(*) AS n FROM achievement_definitions')).rows[0].n)>=200)throw new AppearanceError(409,'definition_limit');
 const row=(await c.query('INSERT INTO achievement_definitions(request_id,title,description,icon,rule,threshold,comic_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[v.requestId,d.title,d.description,d.icon,d.rule,d.threshold,d.comic_id,who.userId])).rows[0];await log(c,row.id,who.userId,null,'CREATED');return row;
 }
 const row=(await c.query("UPDATE achievement_definitions SET title=$3,description=$4,icon=$5,rule=$6,threshold=$7,comic_id=$8,revision=revision+1 WHERE id=$1 AND revision=$2 AND state='DRAFT' RETURNING *",[id(v.id),revisionValue(v.revision),d.title,d.description,d.icon,d.rule,d.threshold,d.comic_id])).rows[0];if(!row)throw new AppearanceError(409,'definition_changed');await log(c,row.id,who.userId,null,'UPDATED');return row;
 }
 if(v.action==='publish'||v.action==='archive'){
 strictObject(v,['action','id','revision']);const publish=v.action==='publish';const old=(await c.query('SELECT * FROM achievement_definitions WHERE id=$1 FOR UPDATE',[id(v.id)])).rows[0];if(!old||old.revision!==revisionValue(v.revision)||old.state!==(publish?'DRAFT':'PUBLISHED'))throw new AppearanceError(409,'definition_changed');
 if(publish&&old.comic_id!==null&&!(await c.query("SELECT id FROM comics WHERE id=$1 AND visibility='SHARED' AND publication_status='PUBLISHED' FOR SHARE",[old.comic_id])).rowCount)throw new AppearanceError(409,'book_unavailable');
 const row=(await c.query('UPDATE achievement_definitions SET state=$2,revision=revision+1 WHERE id=$1 RETURNING *',[old.id,publish?'PUBLISHED':'ARCHIVED'])).rows[0];await log(c,row.id,who.userId,null,publish?'PUBLISHED':'ARCHIVED');return row;
 }
 if(v.action==='grant'||v.action==='revoke'){
 strictObject(v,['action','id','userId','reason']);const target=id(v.userId),award=id(v.id);if(typeof v.reason!=='string'||!v.reason.trim()||Array.from(v.reason.trim()).length>240||/[\x00-\x1f]/.test(v.reason))throw new AppearanceError(400,'invalid_reason');
 if(!(await c.query('SELECT id FROM users WHERE id=$1 AND is_active=true AND deleted_at IS NULL FOR SHARE',[target])).rowCount)throw new AppearanceError(404,'user_unavailable');
 const d=(await c.query('SELECT * FROM achievement_definitions WHERE id=$1 FOR SHARE',[award])).rows[0];if(!d||d.state==='DRAFT'||v.action==='grant'&&d.state!=='PUBLISHED')throw new AppearanceError(409,'published_required');
 const old=(await c.query('SELECT * FROM achievement_grants WHERE user_id=$1 AND achievement_id=$2 FOR UPDATE',[target,award])).rows[0];
 await c.query("SELECT set_config('dracoteka.cosmetic_actor',$1,true),set_config('dracoteka.cosmetic_reason',$2,true)",[String(who.userId),v.reason.trim()]);
 if(v.action==='revoke'){if(!old)throw new AppearanceError(404,'grant_not_found');if(old.revoked_at)return {ok:true};await c.query('UPDATE achievement_grants SET revoked_at=clock_timestamp(),reason=$3 WHERE user_id=$1 AND achievement_id=$2',[target,award,v.reason.trim()]);await log(c,award,who.userId,target,'REVOKED',v.reason.trim());}
 else{if(old&&!old.revoked_at)return {ok:true};await c.query("INSERT INTO achievement_grants(user_id,achievement_id,origin,reason) VALUES($1,$2,'MANUAL',$3) ON CONFLICT(user_id,achievement_id) DO UPDATE SET revoked_at=NULL,reason=EXCLUDED.reason",[target,award,v.reason.trim()]);await log(c,award,who.userId,target,old?'RESTORED':'MANUAL_GRANTED',v.reason.trim());}
 return {ok:true};
 }
 throw new AppearanceError(400,'invalid_action');
 });
}
async function syncForUser(c:PoolClient,userId:number){
 const queued=(await c.query('SELECT version FROM cosmetic_progress_queue WHERE user_id=$1 FOR UPDATE',[userId])).rows[0];
 const f=await facts(c,userId);
 const defs=(await c.query("SELECT * FROM achievement_definitions WHERE state='PUBLISHED' ORDER BY id FOR SHARE")).rows as Definition[];
 for(const d of defs){if(!qualifies(d,f))continue;const added=await c.query("INSERT INTO achievement_grants(user_id,achievement_id,origin) VALUES($1,$2,'AUTO') ON CONFLICT DO NOTHING RETURNING achievement_id",[userId,d.id]);if(added.rowCount)await log(c,d.id,null,userId,'AUTO_GRANTED');}
 if(queued)await c.query('DELETE FROM cosmetic_progress_queue WHERE user_id=$1 AND version=$2',[userId,queued.version]);
}
export async function syncAchievements(who:Actor){await transaction(who,false,c=>syncForUser(c,who.userId));return ownAwards(who.userId);}
// Runs only AFTER the progress transaction commits. A rollback leaves no queue entry.
// A reward failure leaves the durable entry for the next progress/profile/collection visit.
export async function processProgressRewards(userId:number){
 if(!achievementsEnabled())return;
 // Cursor/image requests do not compete for the authority lock when no progress awaits rewards.
 try{if(!(await pool.query('SELECT user_id FROM cosmetic_progress_queue WHERE user_id=$1',[userId])).rowCount)return;}catch{console.error('cosmetic_progress_pending: database unavailable; retry retained');return;}
 const c=await pool.connect().catch(()=>null);
 if(!c){console.error('cosmetic_progress_pending: database unavailable; retry retained');return;}
 try{
 await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock($1)',[ACCOUNT_AUTHORITY_ADVISORY_LOCK]);
 if(!(await c.query('SELECT id FROM users WHERE id=$1 AND is_active AND deleted_at IS NULL FOR SHARE',[userId])).rowCount){await c.query('ROLLBACK');return;}
 if((await c.query('SELECT user_id FROM cosmetic_progress_queue WHERE user_id=$1 FOR UPDATE',[userId])).rowCount)await syncForUser(c,userId);
 await c.query('COMMIT');
 }catch{await c.query('ROLLBACK').catch(()=>undefined);console.error('cosmetic_progress_pending: reward processing failed; durable retry retained');}finally{c.release();}
}
export async function ownAwards(userId:number):Promise<Award[]>{if(!achievementsEnabled())return [];await processProgressRewards(userId);const decorations=new Map((await achievementDecorations()).map(d=>[d.id,d]));const [f,rows]=await Promise.all([facts(pool,userId),pool.query("SELECT d.*,g.earned_at,g.revoked_at FROM achievement_definitions d LEFT JOIN achievement_grants g ON g.achievement_id=d.id AND g.user_id=$1 WHERE d.state='PUBLISHED' OR g.user_id IS NOT NULL ORDER BY (g.earned_at IS NOT NULL AND g.revoked_at IS NULL) DESC,d.id",[userId])]);return rows.rows.map(d=>({imageUrl:decorations.get(d.id)?.image_id?'/media/rewards/'+decorations.get(d.id)!.image_id+'.webp':null,category:decorations.get(d.id)?.category??'',rarity:decorations.get(d.id)?.rarity??'Обычная',frames:decorations.get(d.id)?.frames??[],id:d.id,title:d.title,description:d.description,icon:d.icon,rule:d.rule,threshold:d.threshold,comic_id:d.comic_id,value:awardValue(d,f),earned_at:d.earned_at?.toISOString()??null,revoked_at:d.revoked_at?.toISOString()??null}));}
export async function exportAwards(userId:number){if(!achievementsEnabled())return [];return (await pool.query('SELECT achievement_id,earned_at,origin,revoked_at,reason FROM achievement_grants WHERE user_id=$1 ORDER BY achievement_id',[userId])).rows;}
