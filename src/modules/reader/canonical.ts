import 'server-only';
import type {PoolClient} from 'pg';
import {WholeError} from '@/modules/whole-comic/policy';

type Subject={id:number;chapter_id:number|null;total_pages:number|null};
export async function canonicalLock(c:PoolClient,userId:number,b:Subject){
 const shelf=(await c.query('SELECT * FROM user_comics WHERE user_id=$1 AND comic_id=$2 AND in_library=true FOR UPDATE',[userId,b.id])).rows[0];
 if(!shelf)return null;
 await c.query('INSERT INTO reader_canonical_revisions(user_id,comic_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[userId,b.id]);
 return shelf;
}
export async function canonicalRevision(c:PoolClient,userId:number,comicId:number){return (await c.query('SELECT revision::text FROM reader_canonical_revisions WHERE user_id=$1 AND comic_id=$2',[userId,comicId])).rows[0]?.revision??'0';}
export async function canonicalState(c:PoolClient,userId:number,b:Subject){
 if(b.chapter_id!=null){const h=(await c.query('SELECT read_at,rating FROM user_chapter_reads WHERE user_id=$1 AND chapter_id=$2',[userId,b.chapter_id])).rows[0];return {alreadyRead:!!h,legacyPages:0};}
 const p=(await c.query('SELECT pages FROM whole_comic_progress WHERE user_id=$1 AND comic_id=$2',[userId,b.id])).rows[0];return {alreadyRead:!!b.total_pages&&p?.pages===b.total_pages,legacyPages:p?.pages??0};
}
export async function prepareProgress(c:PoolClient,userId:number,b:Subject,edition:Record<string,unknown>){
 let state=await canonicalState(c,userId,b),fence=await canonicalRevision(c,userId,b.id);
 const old=(await c.query('SELECT * FROM reader_progress WHERE user_id=$1 AND edition_id=$2 FOR UPDATE',[userId,edition.id])).rows[0];
 const v1=old?.baseline_revision!=null&&old.baseline_origin==='V1_OBSERVED';
 if(v1&&!b.chapter_id&&old.completed>state.legacyPages){
  const total=Number((await c.query('SELECT count(*) n FROM reader_pages WHERE edition_id=$1',[edition.id])).rows[0].n);
  await recordCanonical(c,userId,b,old.completed,total);state=await canonicalState(c,userId,b);fence=await canonicalRevision(c,userId,b.id);
 }
 const mapping=edition.legacy_page_map as {pageIds?:string[]}|null;
 if(!b.chapter_id&&state.legacyPages>0&&!mapping&&!(old?.baseline_revision!=null&&((old.baseline_origin==='OBSERVED'&&String(old.baseline_revision)!=='0')||old.completed>=state.legacyPages)))throw new WholeError(409,'legacy_pagination_mapping_required');
 if(!old||old.baseline_revision==null||v1){
  // Only an explicitly reviewed bijection may import legacy declared progress.
  const completed=b.chapter_id?0:v1?Math.max(old.completed,state.legacyPages):state.legacyPages;
  await c.query(`INSERT INTO reader_progress(user_id,edition_id,completed,baseline_revision,baseline_origin) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(user_id,edition_id) DO UPDATE SET completed=$3,baseline_revision=$4,baseline_origin=$5,revision=reader_progress.revision+1`,[userId,edition.id,completed,fence,completed&&(!v1||state.legacyPages>old.completed)?'LEGACY_DECLARED':'OBSERVED']);
  // A manual/old-client WHOLE write can invalidate an existing baseline. Move
  // its cursor only with a reviewed map and a declaration newer than that cursor.
  // Ordinary V2 page observations must keep their precise saved position.
  if(b.chapter_id==null&&old?.baseline_revision==null&&old&&mapping?.pageIds?.length){
   const declared=(await c.query('SELECT updated_at FROM whole_comic_progress WHERE user_id=$1 AND comic_id=$2',[userId,b.id])).rows[0];
   const cursor=(await c.query('SELECT updated_at FROM reader_cursors WHERE user_id=$1 AND edition_id=$2',[userId,edition.id])).rows[0];
   // Older versions may update pages/revision without touching updated_at.
   if(declared&&cursor&&(old.completed!==completed||declared.updated_at.getTime()>=cursor.updated_at.getTime())){
    const page=mapping.pageIds[Math.min(completed,mapping.pageIds.length-1)];
    await c.query('UPDATE reader_cursors SET page_id=$3,page_offset=0,updated_at=clock_timestamp() WHERE user_id=$1 AND edition_id=$2',[userId,edition.id,page]);
   }
  }
 }
 return {...state,canonicalRevision:fence};
}
export async function recordCanonical(c:PoolClient,userId:number,b:Subject,completed:number,total:number){
 if(b.chapter_id!=null){
  if(completed<total)return;
  await c.query('INSERT INTO user_chapter_reads(user_id,chapter_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[userId,b.chapter_id]);
  const n=Number((await c.query("SELECT count(*) n FROM user_chapter_reads r JOIN chapters h ON h.id=r.chapter_id WHERE r.user_id=$1 AND h.comic_id=$2 AND h.status='RELEASED' AND h.kind='MAIN'",[userId,b.id])).rows[0].n);
  await c.query("UPDATE user_comics SET current_chapter=$3,status=CASE WHEN status='WANT_TO_READ' THEN 'READING' ELSE status END,started_at=coalesce(started_at,clock_timestamp()),updated_at=clock_timestamp() WHERE user_id=$1 AND comic_id=$2",[userId,b.id,n]);
 }else if(completed>0){
  await c.query(`INSERT INTO whole_comic_progress(user_id,comic_id,pages,revision) VALUES($1,$2,$3,1)
   ON CONFLICT(user_id,comic_id) DO UPDATE SET pages=greatest(whole_comic_progress.pages,$3),revision=whole_comic_progress.revision+1,updated_at=clock_timestamp() WHERE whole_comic_progress.pages<$3`,[userId,b.id,completed]);
  await c.query("UPDATE user_comics SET status=CASE WHEN $3=$4 THEN 'COMPLETED' WHEN status='WANT_TO_READ' THEN 'READING' ELSE status END,started_at=coalesce(started_at,clock_timestamp()),completed_at=CASE WHEN $3=$4 THEN coalesce(completed_at,clock_timestamp()) ELSE completed_at END,updated_at=clock_timestamp() WHERE user_id=$1 AND comic_id=$2",[userId,b.id,completed,total]);
 }
}
