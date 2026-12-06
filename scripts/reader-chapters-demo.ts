import {pool} from '../src/db';
import * as reader from '../src/modules/reader/service';
import {hashPassword} from '../src/modules/auth/password';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const target=new URL(process.env.DATABASE_URL??'');
if(target.hostname!=='127.0.0.1'||target.port!=='55770'||target.pathname!=='/reader_chapters'||target.username!=='reader_chapters')throw Error('Disposable chapter demo database only');
const out='.qa/reader-chapters',media=path.resolve(out,'media','covers');
async function main(){
 if((await pool.query("SELECT 1 FROM comics WHERE slug LIKE 'chapter-demo-%'")).rowCount)throw Error('Demo already exists; preserve it');
 await mkdir(media,{recursive:true});
 await pool.query('CREATE TABLE IF NOT EXISTS reader_test_assets(version_id uuid PRIMARY KEY,bytes bytea NOT NULL)');
 const image=await readFile('public/images/fantasy-editorial/catalog/catalog-fireplace-dragon.webp');
 const art:Record<string,string>={};
 for(const [name,w,h]of [['desktop',1600,800],['mobile',900,900],['wide',2400,900]] as const){const filename=randomUUID()+'.webp';await sharp(image).resize(w,h,{fit:'cover'}).webp({quality:80}).toFile(path.join(media,filename));art[name]='/media/covers/'+filename;}
 const password='ChapterDemo-'+randomBytes(18).toString('base64url'),passwordHash=await hashPassword(password);
 const accounts:Record<string,{userId:number;sessionId:number}>={};
 for(const [key,role]of [['admin','ADMIN'],['reader','USER'],['editor','EDITOR']] as const){
  const userId=(await pool.query('INSERT INTO users(email,password_hash,display_name,role,email_verified_at) VALUES($1,$2,$3,$4,now()) RETURNING id',[`chapter-${key}@example.invalid`,passwordHash,`Демонстрация · ${key}`,role])).rows[0].id;
  const sessionId=(await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '7 days') RETURNING id",[userId,createHash('sha256').update(randomBytes(32)).digest('hex')])).rows[0].id;
  accounts[key]={userId,sessionId};
 }
 const category=(await pool.query("INSERT INTO categories(slug,name) VALUES('chapter-demo','Демонстрация читалки') RETURNING id")).rows[0].id;
 const works=[];
 for(const [mode,title]of [['WHOLE','У камина — цельная история'],['SINGLE','Лесная тропа — однотомник'],['MULTI','Мезолит — демонстрация томов']] as const){
  const slug='chapter-demo-'+mode.toLowerCase(),id=(await pool.query("INSERT INTO comics(slug,title,category_id,visibility,publication_status,cover_url,source_url) VALUES($1,$2,$3,'SHARED','PUBLISHED',$4,$5) RETURNING id",[slug,title,category,art.desktop,'http://127.0.0.1:3130'+art.wide])).rows[0].id;
  await pool.query('INSERT INTO comic_reading_settings(comic_id,mode,total_pages,reading_minutes,revision) VALUES($1,$2,$3,$4,1)',[id,mode,mode==='WHOLE'?20:null,mode==='WHOLE'?7:null]);
  for(const a of Object.values(accounts))await pool.query("INSERT INTO user_comics(user_id,comic_id,in_library,status) VALUES($1,$2,true,'READING')",[a.userId,id]);
  const chapters=[];
  if(mode==='WHOLE'){
   for(const threshold of [0,50,100])await pool.query('INSERT INTO whole_comic_scenes(comic_id,threshold,desktop,mobile,wide) VALUES($1,$2,$3,$4,$5)',[id,threshold,art.desktop,art.mobile,art.wide]);
   await pool.query('INSERT INTO whole_comic_progress(user_id,comic_id,pages,revision) VALUES($1,$2,7,1)',[accounts.reader.userId,id]);
  }else{
   for(const [i,kind,status,internal]of [[1,'MAIN','RELEASED',true],[2,'MAIN','RELEASED',false],[3,'MAIN','RELEASED',true],[4,'SPECIAL','RELEASED',true],[5,'MAIN','SCHEDULED',false]] as const){
    const volume=mode==='MULTI'?(i<3?1:2):null;
    const chapterId=(await pool.query('INSERT INTO chapters(comic_id,display_code,title,kind,status,sort_order,volume_number,source_url,cover_url,page_count,reading_minutes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,4,2) RETURNING id',[id,kind==='SPECIAL'?'Бонус':`Глава ${i}`,i===2?'Внешний источник':i===5?'Ожидаемая глава':`Лесная встреча ${i}`,kind,status,i,volume,'http://127.0.0.1:3130'+art.desktop,art.desktop])).rows[0].id;
    chapters.push({id:chapterId,kind,status,internal});
   }
   if(mode==='MULTI')for(const [v,title]of [[1,'Начало пути'],[2,'За перевалом']])await pool.query('INSERT INTO comic_volume_titles(comic_id,volume_number,title) VALUES($1,$2,$3)',[id,v,title]);
   await pool.query("INSERT INTO user_chapter_reads(user_id,chapter_id,rating,read_at) VALUES($1,$2,5,'2026-12-01T10:00:00Z')",[accounts.reader.userId,chapters[0].id]);
   await pool.query('UPDATE user_comics SET current_chapter=1 WHERE user_id=$1 AND comic_id=$2',[accounts.reader.userId,id]);
  }
  const editions=[];
  for(const chapter of mode==='WHOLE'?[null]:chapters.filter(c=>c.internal)){
   const n=mode==='WHOLE'?20:4,names=Array.from({length:n},(_,i)=>`page-${i+1}.${['jpg','png','webp'][i%3]}`).reverse();
   let draft=await reader.create(accounts.admin,{comicId:id,chapterId:chapter?.id,names,requestId:randomUUID()});
   for(const p of draft.pages){
    const width=900,height=p.position%2?1300:800,format=p.filename.endsWith('.png')?'png':p.filename.endsWith('.webp')?'webp':'jpeg';
    const label=Buffer.from(`<svg width="900" height="60"><rect width="900" height="60" fill="#182e24"/><text x="24" y="40" fill="#eee5c9" font-size="28">${mode} · ${chapter?.id??'WHOLE'} · ${p.position}</text></svg>`);
    const bytes=await sharp(image).resize(width,height,{fit:'cover'}).composite([{input:label,top:0,left:0}]).toFormat(format).toBuffer();
    draft=await reader.upload(accounts.admin,p.id,bytes,{width,height,mime:`image/${format}`});
   }
   const legacyMapping=mode==='WHOLE'?{pageIds:draft.pages.map(p=>p.id),evidence:'Демонстрационная исходная пагинация определена тем же fixture manifest: UUID каждой страницы и raster label проверены при генерации; это отдельный синтетический reference, не предположение по количеству.'}:undefined;
   const published=await reader.mutate(accounts.admin,{action:'publish',editionId:draft.edition.id,revision:draft.edition.revision,manifestRevision:draft.edition.revision,legacyMapping});
   editions.push({chapterId:chapter?.id??null,id:published.edition.id,pageIds:published.pages.map(p=>p.id)});
  }
  works.push({id,slug,mode,chapters,editions});
 }
 await writeFile(path.join(out,'demo.json'),JSON.stringify({accounts,works,art,mediaRoot:path.dirname(media)},null,2));
 await writeFile(path.join(out,'LOCAL_ACCESS.txt'),`LOCAL TEST DATA ONLY\nhttp://127.0.0.1:3131/login\nReader: chapter-reader@example.invalid\nAdmin: chapter-admin@example.invalid\nEditor: chapter-editor@example.invalid\nPassword: ${password}\nDo not publish this file or include it in evidence.\n`);
 console.log(JSON.stringify({status:'READY',works:works.map(w=>({mode:w.mode,url:'http://127.0.0.1:3131/comics/'+w.slug})),passwordLocation:'local ignored LOCAL_ACCESS.txt only'}));
}
main().finally(()=>pool.end());
