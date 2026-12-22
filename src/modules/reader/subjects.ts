import 'server-only';
import {pool} from '@/db';
import type {PoolClient} from 'pg';
import {WholeError, safeSource} from '@/modules/whole-comic/policy';
import type {InvitationActor} from '@/modules/auth/beta-invitation-admin';
import {enabled} from './config';

export const subjectHref=(comicId:number,chapterId?:number|null)=>chapterId?`/read/${comicId}/chapter/${chapterId}`:`/read/${comicId}`;
export async function resolveSubject(c:PoolClient,comicId:number,actor:InvitationActor,manage=false,chapterId?:number|null){
 const b=(await c.query("SELECT c.id,c.title,c.slug,c.source_url,s.mode,s.total_pages,s.published_reader_edition_id FROM comics c LEFT JOIN comic_reading_settings s ON s.comic_id=c.id WHERE c.id=$1 AND (c.visibility='SHARED' OR c.owner_user_id=$2) AND ($3::boolean OR c.publication_status='PUBLISHED') FOR SHARE OF c",[comicId,actor.userId,manage])).rows[0];
 if(!b)throw new WholeError(404,'not_found');
 if(chapterId!=null){
  if(b.mode==='WHOLE')throw new WholeError(404,'not_found');
  const h=(await c.query('SELECT h.*,v.title AS volume_title FROM chapters h LEFT JOIN comic_volume_titles v ON v.comic_id=h.comic_id AND v.volume_number=h.volume_number WHERE h.id=$1 AND h.comic_id=$2 FOR SHARE OF h',[chapterId,comicId])).rows[0];
  if(!h||(!manage&&h.status!=='RELEASED'))throw new WholeError(404,'not_found');
  return {...b,chapter_id:h.id,published_reader_edition_id:h.published_reader_edition_id,chapter_display_code:h.display_code,chapter_plain_title:h.title,chapter_title:[h.display_code,h.title].filter(Boolean).join(' · ')||'Глава',volume_title:h.volume_number==null?null:`Том ${h.volume_number}${h.volume_title?' — '+h.volume_title:''}`,kind:h.kind};
 }
 if(b.mode!=='WHOLE')throw new WholeError(404,'not_found');
 return {...b,chapter_id:null,chapter_title:null,volume_title:null,kind:null};
}
export async function chapterNavigation(c:PoolClient,b:Awaited<ReturnType<typeof resolveSubject>>,userId?:number){
 if(!b.chapter_id)return {previous:null,next:null,chapters:[]};
 const rows=(await c.query("SELECT h.id,h.display_code,h.title,h.source_url,h.volume_number,h.cover_url,vt.title AS volume_title,EXISTS(SELECT 1 FROM user_chapter_reads r WHERE r.chapter_id=h.id AND r.user_id=$3) AS is_read,e.id AS edition_id FROM chapters h LEFT JOIN reader_editions e ON e.id=h.published_reader_edition_id AND e.comic_id=h.comic_id AND e.chapter_id=h.id AND e.state='PUBLISHED' LEFT JOIN comic_volume_titles vt ON vt.comic_id=h.comic_id AND vt.volume_number=h.volume_number WHERE h.comic_id=$1 AND h.kind=$2 AND h.status='RELEASED' ORDER BY h.sort_order,h.id",[b.id,b.kind,userId??null])).rows;
 const accessible=rows.flatMap(h=>{const external=safeSource(h.source_url)||safeSource(b.source_url);return h.edition_id||external?[{id:h.id,title:[h.display_code,h.title].filter(Boolean).join(' · ')||'Глава',href:h.edition_id?subjectHref(b.id,h.id):external!,external:!h.edition_id,read:h.is_read,coverUrl:h.cover_url,volumeTitle:h.volume_number==null?null:`Том ${h.volume_number}${h.volume_title?' · '+h.volume_title:''}`}]:[];});
 const i=accessible.findIndex(h=>h.id===b.chapter_id);return {previous:i>0?accessible[i-1]:null,next:i>=0?accessible[i+1]??null:null,chapters:accessible};
}
export type ReaderTarget={href:string;chapterId:number|null;hasCursor:boolean};
export async function readerTargets(comicId:number,viewerId:number|null):Promise<{whole:ReaderTarget|null;chapters:Record<number,ReaderTarget>;resume:ReaderTarget|null}>{
 const empty={whole:null,chapters:{},resume:null};if(!enabled())return empty;
 const rows=(await pool.query(`SELECT e.chapter_id,cur.updated_at FROM comics b JOIN reader_editions e ON e.comic_id=b.id
 LEFT JOIN comic_reading_settings s ON s.comic_id=b.id LEFT JOIN chapters h ON h.comic_id=b.id AND h.id=e.chapter_id
 LEFT JOIN reader_progress rp ON rp.edition_id=e.id AND rp.user_id=$2
 LEFT JOIN whole_comic_progress wp ON wp.comic_id=b.id AND wp.user_id=$2
 LEFT JOIN reader_cursors cur ON cur.edition_id=e.id AND cur.user_id=$2
 WHERE b.id=$1 AND b.publication_status='PUBLISHED' AND (b.visibility='SHARED' OR b.owner_user_id=$2) AND e.state='PUBLISHED'
 AND (e.chapter_id IS NOT NULL OR coalesce(wp.pages,0)=0 OR e.legacy_page_map IS NOT NULL OR (rp.baseline_revision IS NOT NULL AND (rp.completed>=wp.pages OR (rp.baseline_revision<>0 AND rp.baseline_origin='OBSERVED'))))
 AND ((e.chapter_id IS NULL AND s.mode='WHOLE' AND s.published_reader_edition_id=e.id) OR (e.chapter_id IS NOT NULL AND h.status='RELEASED' AND h.published_reader_edition_id=e.id AND coalesce(s.mode,'SINGLE')<>'WHOLE'))
 ORDER BY cur.updated_at DESC NULLS LAST,e.id`,[comicId,viewerId])).rows;
 const out:{whole:ReaderTarget|null;chapters:Record<number,ReaderTarget>;resume:ReaderTarget|null}={...empty,chapters:{}};
 for(const r of rows){const t={href:subjectHref(comicId,r.chapter_id),chapterId:r.chapter_id,hasCursor:!!r.updated_at};if(r.chapter_id==null)out.whole=t;else out.chapters[r.chapter_id]=t;if(t.hasCursor&&!out.resume)out.resume=t;}
 return out;
}
