// Explicit, repeatable staging QA seed. Never called by application startup.
import {readFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {Pool} from 'pg';
const u=new URL(process.env.DATABASE_URL??'http://invalid');
if(process.env.COMIC_DIARY_DEPLOYMENT_ENV!=='staging'||process.env.READER_STORAGE!=='staging-fixture'||process.env.READER_MVP_ENABLED!=='true'||u.hostname!=='db'||u.port!=='5432'||u.pathname!=='/comic_diary_stage'||u.username!=='comic_stage')throw Error('REFUSED: isolated staging fixture only');
const email=process.env.READER_FIXTURE_USER_EMAIL;if(!email||!email.endsWith('@example.invalid'))throw Error('Explicit existing synthetic user required');
const bytes=await readFile('public/images/fantasy-editorial/catalog/catalog-fireplace-dragon.webp');if(bytes.length>1024*1024)throw Error('fixture size');
const hash=v=>createHash('sha256').update(v).digest('hex'),sha=hash(bytes),pool=new Pool({connectionString:process.env.DATABASE_URL}),c=await pool.connect();
try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(hashtext('reader-stage-fixture-v1'))");
 const user=(await c.query('SELECT id FROM users WHERE email=$1 AND is_active=true AND email_verified_at IS NOT NULL',[email])).rows[0];if(!user)throw Error('Synthetic QA user not found');
 let comic=(await c.query("SELECT id FROM comics WHERE slug='reader-polish-stage-fixture'")).rows[0];
 if(!comic){const cat=(await c.query('SELECT id FROM categories ORDER BY id LIMIT 1')).rows[0];if(!cat)throw Error('Seed existing stage catalog first');
  comic=(await c.query("INSERT INTO comics(slug,title,category_id,visibility,publication_status) VALUES('reader-polish-stage-fixture','У камина — тестовая читалка',$1,'SHARED','PUBLISHED') RETURNING id",[cat.id])).rows[0];
  await c.query("INSERT INTO comic_reading_settings(comic_id,mode,total_pages,revision) VALUES($1,'WHOLE',20,1)",[comic.id]);
  const edition=randomUUID();await c.query('INSERT INTO reader_editions(id,comic_id,created_by) VALUES($1,$2,$3)',[edition,comic.id,user.id]);const manifest=[];
  for(let i=1;i<=20;i++){const id=randomUUID();await c.query("INSERT INTO reader_pages(id,edition_id,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime) VALUES($1,$2,$3,$4,'READY','fixture/fireplace-v1','public-illustration-v1',$5,$6,3000,1200,'image/webp')",[id,edition,i,`fixture-${i}.webp`,sha,bytes.length]);manifest.push({id,position:i,status:'READY',version_id:'public-illustration-v1',sha256:sha});}
  await c.query("UPDATE reader_editions SET state='PUBLISHED',revision=2,manifest_sha=$2 WHERE id=$1",[edition,hash(JSON.stringify(manifest))]);await c.query('UPDATE comic_reading_settings SET published_reader_edition_id=$1 WHERE comic_id=$2',[edition,comic.id]);
 }
 const rows=(await c.query('SELECT p.sha256,p.asset_key FROM comic_reading_settings s JOIN reader_pages p ON p.edition_id=s.published_reader_edition_id WHERE s.comic_id=$1',[comic.id])).rows;
 if(rows.length!==20||rows.some(p=>p.sha256!==sha||p.asset_key!=='fixture/fireplace-v1'))throw Error('Existing fixture drift: HOLD');
 await c.query('INSERT INTO user_comics(user_id,comic_id,in_library) VALUES($1,$2,true) ON CONFLICT(user_id,comic_id) DO UPDATE SET in_library=true',[user.id,comic.id]);await c.query('COMMIT');console.log(JSON.stringify({comicId:comic.id,pages:20,physicalFixtureBytes:bytes.length,storage:'read-only image fixture',credentialsLogged:false}));
}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();await pool.end();}
