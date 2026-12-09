import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Pool} from 'pg';
import {drizzle} from 'drizzle-orm/node-postgres';
import {migrate} from 'drizzle-orm/node-postgres/migrator';

const target=new URL(process.env.PRESENTATION_TEST_DATABASE_URL??'');
const ci=process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='Flawden/comic-diary'&&target.hostname==='127.0.0.1'&&target.port==='5432'&&target.username==='comic_diary_ci'&&target.pathname==='/comic_diary_release';
if(target.protocol!=='postgresql:'||!ci||target.search||target.hash)throw Error('Refused non-disposable CI target');

test('0065 to 0066: frozen page binding requires verified matching source',async()=>{
 const root=new Pool({connectionString:target.href}),name='media_binding_'+randomUUID().replaceAll('-',''),folder=mkdtempSync(join(tmpdir(),'media-placement-'));let pool:Pool|undefined,created=false;
 try {
  assert.equal((await root.query("SELECT current_setting('server_version_num')::int/10000 n")).rows[0].n,17);
  await root.query('CREATE DATABASE "'+name+'"');created=true;const child=new URL(target);child.pathname='/'+name;pool=new Pool({connectionString:child.href});const q=pool.query.bind(pool),db=drizzle(pool);
  const journal=JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')),base={...journal,entries:journal.entries.filter((e:{idx:number})=>e.idx<=65)};
  mkdirSync(join(folder,'meta'));writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify(base));for(const e of base.entries)copyFileSync('drizzle/'+e.tag+'.sql',join(folder,e.tag+'.sql'));
  await migrate(db,{migrationsFolder:folder});
  const user=(await q("INSERT INTO users(email,password_hash,role,email_verified_at) VALUES('media-placement@example.invalid','untouched','ADMIN',now()) RETURNING id")).rows[0].id;
  const comic=(await q("INSERT INTO comics(slug,title) VALUES('media-placement','Media placement') RETURNING id")).rows[0].id;
  await q("INSERT INTO comic_reading_settings(comic_id,mode,total_pages,revision) VALUES($1,'WHOLE',2,1)",[comic]);
  const published=randomUUID(),retired=randomUUID(),draft=randomUUID(),legacy=randomUUID(),remote=randomUUID(),pending=randomUUID(),sha='a'.repeat(64),manifest='b'.repeat(64);
  for(const id of [published,retired,draft])await q('INSERT INTO reader_editions(id,comic_id,created_by) VALUES($1,$2,$3)',[id,comic,user]);
  const ready="INSERT INTO reader_pages(id,edition_id,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime,storage_id) VALUES($1,$2,1,'page.webp','READY',$3,$4,$5,10,10,10,'image/webp',$6)";
  await q(ready,[legacy,published,randomUUID(),randomUUID(),sha,null]);
  await q(ready,[remote,retired,'reader-objects/work/page.webp','opaque+/=',sha,'media-a']);
  await q("UPDATE reader_pages SET thumbnail_key='reader-thumbnails/work/page.webp',thumbnail_version_id='thumb-v1',thumbnail_sha256=$2,thumbnail_bytes=8 WHERE id=$1",[remote,'c'.repeat(64)]);
  await q("INSERT INTO reader_pages(id,edition_id,position,filename) VALUES($1,$2,1,'pending.webp')",[pending,draft]);
  const sharedEdition=randomUUID(),shared=randomUUID(),wrong=randomUUID(),draftReady=randomUUID(),withoutThumb=randomUUID();
  await q('INSERT INTO reader_editions(id,comic_id,created_by) VALUES($1,$2,$3)',[sharedEdition,comic,user]);
  await q(ready,[shared,sharedEdition,'reader-objects/work/page.webp','opaque+/=',sha,'media-a']);
  await q("UPDATE reader_pages SET thumbnail_key='reader-thumbnails/work/page.webp',thumbnail_version_id='thumb-v1',thumbnail_sha256=$2,thumbnail_bytes=8 WHERE id=$1",[shared,'c'.repeat(64)]);
  await q(ready.replace('$2,1,','$2,2,'),[wrong,sharedEdition,'reader-objects/work/page.webp','opaque+/=','d'.repeat(64),'media-a']);
  await q(ready.replace('$2,1,','$2,3,'),[withoutThumb,sharedEdition,'reader-objects/work/page.webp','opaque+/=',sha,'media-a']);
  await q(ready.replace('$2,1,','$2,2,'),[draftReady,draft,'reader-objects/work/page.webp','opaque+/=',sha,'media-a']);
  await q("UPDATE reader_editions SET state='PUBLISHED',manifest_sha=$2 WHERE id=$1",[sharedEdition,manifest]);
  await q("UPDATE reader_editions SET state='PUBLISHED',manifest_sha=$2 WHERE id=$1",[published,manifest]);
  await q("UPDATE reader_editions SET state='RETIRED',manifest_sha=$2 WHERE id=$1",[retired,manifest]);
  await q('UPDATE comic_reading_settings SET published_reader_edition_id=$1 WHERE comic_id=$2',[published,comic]);
  await q('INSERT INTO reader_progress(user_id,edition_id,completed,revision) VALUES($1,$2,1,1)',[user,published]);
  await q("INSERT INTO reader_cursors(user_id,edition_id,page_id,page_offset,mode) VALUES($1,$2,$3,0.5,'vertical')",[user,published,legacy]);
  const snapshot=async()=>Promise.all(['reader_pages','reader_editions','comic_reading_settings','reader_progress','reader_cursors'].map(t=>q(`SELECT to_jsonb(x) AS row FROM ${t} x ORDER BY to_jsonb(x)::text`).then(r=>r.rows)));
  const before=await snapshot(),history=(await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  await migrate(db,{migrationsFolder:'drizzle'});assert.deepEqual(await snapshot(),before);
  const after=(await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  assert.deepEqual(after.slice(0,66),history);assert.equal(after.length,journal.entries.length);assert.equal(after[66].hash,createHash('sha256').update(readFileSync('drizzle/0066_reader_page_media_bindings.sql')).digest('hex'));
  await migrate(db,{migrationsFolder:'drizzle'});assert.deepEqual((await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows,after);
  assert.equal((await q('SELECT count(*)::int n FROM reader_page_media_bindings')).rows[0].n,0);
  const full=randomUUID(),thumb=randomUUID(),other=randomUUID(),p1=randomUUID(),p2=randomUUID(),p3=randomUUID(),replica=randomUUID();
  for(const [id,h,n] of [[full,sha,10],[thumb,'c'.repeat(64),8],[other,sha,10]])await q("INSERT INTO media_contents(id,sha256,bytes,mime) VALUES($1,$2,$3,'image/webp')",[id,h,n]);
  const placement="INSERT INTO media_placements(id,content_id,storage_id,object_key,version_id,sha256,bytes,mime,verified_at,verification_id) VALUES($1,$2,$3,$4,$5,$6,$7,'image/webp',now(),$8)";
  await q(placement,[p1,full,'media-a','reader-objects/work/page.webp','opaque+/=',sha,10,randomUUID()]);
  await q(placement,[p2,thumb,'media-a','reader-thumbnails/work/page.webp','thumb-v1','c'.repeat(64),8,randomUUID()]);
  await q(placement,[p3,other,'media-b','reader-objects/work/page.webp','opaque+/=',sha,10,randomUUID()]);
  await q(placement,[replica,full,'media-b','new/page.webp','v2',sha,10,randomUUID()]);
  const active='INSERT INTO media_active_placements(content_id,placement_id) VALUES($1,$2)';
  const bind='INSERT INTO reader_page_media_bindings(page_id,edition_id,variant,content_id,origin_placement_id) VALUES($1,$2,$3,$4,$5)';
  await assert.rejects(q(bind,[remote,retired,'FULL',full,p1]),{code:'23503'}); // no active pointer
  await q(active,[full,p1]);await q(active,[thumb,p2]);await q(active,[other,p3]);
  for(const args of [[legacy,published,'FULL',full,p1],[pending,draft,'FULL',full,p1],[draftReady,draft,'FULL',full,p1],
   [remote,published,'FULL',full,p1],[remote,retired,'FULL',other,p3],[remote,retired,'FULL',full,replica],
   [remote,retired,'FULL',thumb,p2],[remote,retired,'FULL',full,p2],[remote,retired,'THUMB',full,p1],
   [wrong,sharedEdition,'FULL',full,p1],[withoutThumb,sharedEdition,'THUMB',thumb,p2],[remote,retired,'OTHER',full,p1]])
   await assert.rejects(q(bind,args),{code:'23514'});
  await q(bind,[remote,retired,'FULL',full,p1]);await q(bind,[remote,retired,'THUMB',thumb,p2]);
  // Shared clone locator binds to the same content, not merely equal SHA.
  await q(bind,[shared,sharedEdition,'FULL',full,p1]);await q(bind,[shared,sharedEdition,'THUMB',thumb,p2]);
  await assert.rejects(q(bind,[remote,retired,'FULL',full,p1]),{code:'23505'});
  await assert.rejects(q('UPDATE reader_page_media_bindings SET content_id=$2 WHERE page_id=$1',[remote,other]),{code:'23514'});
  await assert.rejects(q('DELETE FROM reader_page_media_bindings WHERE page_id=$1',[remote]),{code:'23514'});
  await assert.rejects(q("UPDATE reader_editions SET state='DRAFT' WHERE id=$1",[retired]),{code:'23514'});
  await assert.rejects(q('UPDATE reader_pages SET edition_id=$2,position=3 WHERE id=$1',[remote,draft]),{code:'23503'});
  await assert.rejects(q('UPDATE reader_pages SET sha256=$2 WHERE id=$1',[remote,'d'.repeat(64)]),/immutable reader edition/);
  const bindings=async()=>(await q('SELECT * FROM reader_page_media_bindings ORDER BY page_id,variant')).rows;
  const frozen=await bindings();
  assert.equal((await q('UPDATE media_active_placements SET placement_id=$2,revision=revision+1 WHERE content_id=$1 AND revision=1',[full,replica])).rowCount,1);
  assert.deepEqual(await bindings(),frozen);assert.deepEqual(await snapshot(),before);
  // New historical binding can refer to the same original placement even after CAS;
  // no reader uses the active pointer yet, and original bytes must be retained.
  await q(bind,[withoutThumb,sharedEdition,'FULL',full,p1]);
  assert.equal((await q('SELECT placement_id FROM media_active_placements WHERE content_id=$1',[full])).rows[0].placement_id,replica);
  await assert.rejects(q('DELETE FROM media_active_placements WHERE content_id=$1',[full]),{code:'23514'});
  assert.deepEqual(await snapshot(),before);
 } finally {await pool?.end();if(created)await root.query('DROP DATABASE "'+name+'"');await root.end();rmSync(folder,{recursive:true,force:true});}
});
