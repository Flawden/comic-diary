import 'server-only';
import {pool} from '@/db';
import type {PoolClient} from 'pg';
import {canUseFullAccountSession} from '@/modules/auth/registration-activation-policy';
import {ACCOUNT_AUTHORITY_ADVISORY_LOCK} from '@/modules/auth/account-administration';
import {AppearanceError,revisionValue} from '@/modules/appearance/policy';
import {normalizeReaderProfile} from './policy';
export const personalEnabled=()=>process.env.PERSONAL_SPACE_ENABLED==='true';
export async function ownReaderProfile(userId:number){
 if(!personalEnabled())return {bio:'',revision:0,genres:[] as number[],favorites:[] as number[]};
 const row=(await pool.query(`SELECT coalesce(p.bio,'') AS bio,coalesce(p.revision,0) AS revision,
 ARRAY(SELECT g.genre_id FROM reader_profile_genres g WHERE g.user_id=u.id ORDER BY g.genre_id) AS genres,
 ARRAY(SELECT f.comic_id FROM reader_favorites f JOIN comics c ON c.id=f.comic_id WHERE f.user_id=u.id AND (c.visibility='PRIVATE' AND c.owner_user_id=u.id OR c.visibility='SHARED' AND c.publication_status='PUBLISHED') ORDER BY f.created_at DESC,f.comic_id) AS favorites
 FROM users u LEFT JOIN reader_profiles p ON p.user_id=u.id WHERE u.id=$1 AND u.deleted_at IS NULL`,[userId])).rows[0];
 return {bio:row?.bio??'',revision:row?.revision??0,genres:(row?.genres??[]) as number[],favorites:(row?.favorites??[]) as number[]};
}
export async function personalGenres(){return personalEnabled()?(await pool.query('SELECT id,name FROM genres ORDER BY name,id')).rows as {id:number;name:string}[]:[];}
export async function withPersonalActor<T>(actor:{userId:number;sessionId:number},run:(c:PoolClient)=>Promise<T>){
 if(!personalEnabled())throw new AppearanceError(404,'not_found');
 const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock($1)',[ACCOUNT_AUTHORITY_ADVISORY_LOCK]);
 const who=(await c.query('SELECT is_active AS "isActive",email_verified_at AS "emailVerifiedAt",verification_required_at AS "verificationRequiredAt",deleted_at FROM users WHERE id=$1 FOR SHARE',[actor.userId])).rows[0];
 if(!who||who.deleted_at||!canUseFullAccountSession(who))throw new AppearanceError(401,'unauthorized');
 if(!(await c.query('SELECT id FROM sessions WHERE id=$1 AND user_id=$2 AND expires_at>clock_timestamp() FOR SHARE',[actor.sessionId,actor.userId])).rowCount)throw new AppearanceError(401,'unauthorized');
 const result=await run(c);await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export function saveReaderProfile(actor:{userId:number;sessionId:number},input:Record<string,unknown>){
 const data=normalizeReaderProfile(input),revision=revisionValue(input.revision);
 return withPersonalActor(actor,async c=>{
 await c.query('INSERT INTO reader_profiles(user_id) VALUES($1) ON CONFLICT DO NOTHING',[actor.userId]);
 const old=(await c.query('SELECT revision FROM reader_profiles WHERE user_id=$1 FOR UPDATE',[actor.userId])).rows[0];
 if(old.revision!==revision)throw new AppearanceError(409,'profile_changed');
 const found=await c.query('SELECT id FROM genres WHERE id=ANY($1::int[]) FOR SHARE',[data.genres]);if(found.rowCount!==data.genres.length)throw new AppearanceError(400,'invalid_genres');
 await c.query('UPDATE reader_profiles SET bio=$2,revision=revision+1,updated_at=clock_timestamp() WHERE user_id=$1',[actor.userId,data.bio]);
 await c.query('DELETE FROM reader_profile_genres WHERE user_id=$1',[actor.userId]);
 for(const id of data.genres)await c.query('INSERT INTO reader_profile_genres(user_id,genre_id) VALUES($1,$2)',[actor.userId,id]);
 return {...data,revision:revision+1};
 });
}
export function setFavorite(actor:{userId:number;sessionId:number},comicId:unknown,selected:unknown){
 if(typeof comicId!=='number'||!Number.isSafeInteger(comicId)||comicId<1||typeof selected!=='boolean')throw new AppearanceError(400,'invalid_request');
 return withPersonalActor(actor,async c=>{
 const book=await c.query("SELECT id FROM comics WHERE id=$1 AND (visibility='PRIVATE' AND owner_user_id=$2 OR visibility='SHARED' AND publication_status='PUBLISHED') FOR SHARE",[comicId,actor.userId]);
 if(!book.rowCount)throw new AppearanceError(404,'not_found');
 if(selected)await c.query('INSERT INTO reader_favorites(user_id,comic_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[actor.userId,comicId]);else await c.query('DELETE FROM reader_favorites WHERE user_id=$1 AND comic_id=$2',[actor.userId,comicId]);
 return {comicId,selected};
 });
}
export async function readingHistory(userId:number){
 const [history,days]=await Promise.all([
 pool.query("SELECT c.title,c.slug,h.display_code,h.title AS chapter_title,r.read_at FROM user_chapter_reads r JOIN chapters h ON h.id=r.chapter_id JOIN comics c ON c.id=h.comic_id WHERE r.user_id=$1 AND (c.visibility='PRIVATE' AND c.owner_user_id=$1 OR c.visibility='SHARED' AND c.publication_status='PUBLISHED') ORDER BY r.read_at DESC,h.id DESC LIMIT 30",[userId]),
 pool.query("SELECT DISTINCT (r.read_at AT TIME ZONE 'Europe/Moscow')::date::text AS day FROM user_chapter_reads r JOIN chapters h ON h.id=r.chapter_id JOIN comics c ON c.id=h.comic_id WHERE r.user_id=$1 AND r.read_at<=clock_timestamp() AND (c.visibility='PRIVATE' AND c.owner_user_id=$1 OR c.visibility='SHARED' AND c.publication_status='PUBLISHED') ORDER BY day DESC",[userId])]);
 return {history:history.rows as {title:string;slug:string;display_code:string;chapter_title:string|null;read_at:Date}[],days:days.rows.map(r=>String(r.day))};
}

export async function favoriteBooks(userId:number,limit=8,offset=0){
 if(!personalEnabled())return [];
 return (await pool.query("SELECT c.id,c.title,c.slug,c.cover_url,ma.cover_mobile FROM reader_favorites f JOIN comics c ON c.id=f.comic_id LEFT JOIN comic_mobile_art ma ON ma.comic_id=c.id WHERE f.user_id=$1 AND (c.visibility='PRIVATE' AND c.owner_user_id=$1 OR c.visibility='SHARED' AND c.publication_status='PUBLISHED') ORDER BY f.created_at DESC,c.id LIMIT $2 OFFSET $3",[userId,limit,offset])).rows as {id:number;title:string;slug:string;cover_url:string|null;cover_mobile:string|null}[];
}

/** Private export: retain all owned favorite associations, including hidden IDs,
 * without disclosing unavailable book metadata or truncating records. */
export async function exportPersonalData(userId:number){
 if(!personalEnabled())return null;
 return (await pool.query(`SELECT jsonb_build_object(
 'profile',jsonb_build_object('bio',coalesce(p.bio,''),'revision',coalesce(p.revision,0)),
 'genres',coalesce((SELECT jsonb_agg(g.genre_id ORDER BY g.genre_id) FROM reader_profile_genres g WHERE g.user_id=u.id),'[]'::jsonb),
 'favoriteRecords',coalesce((SELECT jsonb_agg(jsonb_build_object('comicId',f.comic_id,'createdAt',f.created_at) ORDER BY f.created_at,f.comic_id) FROM reader_favorites f WHERE f.user_id=u.id),'[]'::jsonb)
 ) AS data FROM users u LEFT JOIN reader_profiles p ON p.user_id=u.id WHERE u.id=$1 AND u.deleted_at IS NULL`,[userId])).rows[0]?.data??null;
}
