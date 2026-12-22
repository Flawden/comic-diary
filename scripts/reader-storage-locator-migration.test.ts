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

test('0062 to 0064: historical immutable pages, manifest, old writers and explicit provider locator',async()=>{
 const root=new Pool({connectionString:target.href}),name='reader_storage_'+randomUUID().replaceAll('-',''),folder=mkdtempSync(join(tmpdir(),'reader-storage-'));let pool:Pool|undefined,created=false;
 try {
  assert.equal((await root.query("SELECT current_setting('server_version_num')::int/10000 n")).rows[0].n,17);
  await root.query('CREATE DATABASE "'+name+'"');created=true;const child=new URL(target);child.pathname='/'+name;pool=new Pool({connectionString:child.href});const q=pool.query.bind(pool),db=drizzle(pool);
  const journal=JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')),base={...journal,entries:journal.entries.filter((e:{idx:number})=>e.idx<=62)};
  mkdirSync(join(folder,'meta'));writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify(base));for(const e of base.entries)copyFileSync('drizzle/'+e.tag+'.sql',join(folder,e.tag+'.sql'));
  await migrate(db,{migrationsFolder:folder});
  const user=(await q("INSERT INTO users(email,password_hash,role,email_verified_at) VALUES('reader-locator@example.invalid','untouched','ADMIN',now()) RETURNING id")).rows[0].id;
  const comic=(await q("INSERT INTO comics(slug,title) VALUES('reader-locator','Reader locator') RETURNING id")).rows[0].id;
  await q("INSERT INTO comic_reading_settings(comic_id,mode,total_pages,revision) VALUES($1,'WHOLE',2,1)",[comic]);
  const published=randomUUID(),draft=randomUUID(),local=randomUUID(),fixture=randomUUID(),pending=randomUUID(),sha='a'.repeat(64),manifest='b'.repeat(64);
  for(const id of [published,draft])await q('INSERT INTO reader_editions(id,comic_id,created_by) VALUES($1,$2,$3)',[id,comic,user]);
  const oldInsert="INSERT INTO reader_pages(id,edition_id,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime) VALUES($1,$2,$3,'page.webp','READY',$4,$5,$6,10,10,10,'image/webp')";
  await q(oldInsert,[local,published,1,randomUUID(),randomUUID(),sha]);await q(oldInsert,[fixture,published,2,'fixture/fireplace-v1','public-illustration-v1',sha]);
  await q('INSERT INTO reader_pages(id,edition_id,position,filename) VALUES($1,$2,1,\'pending.webp\')',[pending,draft]);
  await q("UPDATE reader_editions SET state='PUBLISHED',manifest_sha=$2 WHERE id=$1",[published,manifest]);
  await q('UPDATE comic_reading_settings SET published_reader_edition_id=$1 WHERE comic_id=$2',[published,comic]);
  const pages=()=>q('SELECT to_jsonb(p)-ARRAY[\'storage_id\',\'thumbnail_key\',\'thumbnail_version_id\',\'thumbnail_sha256\',\'thumbnail_bytes\'] AS page FROM reader_pages p ORDER BY id').then(r=>r.rows);
  const before=await pages(),editions=(await q('SELECT * FROM reader_editions ORDER BY id')).rows,history=(await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  await migrate(db,{migrationsFolder:'drizzle'});assert.deepEqual(await pages(),before);assert.deepEqual((await q('SELECT * FROM reader_editions ORDER BY id')).rows,editions);
  assert.equal((await q('SELECT count(*)::int n FROM reader_pages WHERE storage_id IS NOT NULL')).rows[0].n,0);
  const after=(await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;assert.deepEqual(after.slice(0,63),history);assert.equal(after.length,journal.entries.length);assert.equal(after[63].hash,createHash('sha256').update(readFileSync('drizzle/0063_reader_storage_locator.sql')).digest('hex'));
  await migrate(db,{migrationsFolder:'drizzle'});assert.deepEqual((await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows,after);
  // Old writer may insert/clone legacy rows and update drafts without knowing storage_id.
  await q(oldInsert,[randomUUID(),draft,2,randomUUID(),randomUUID(),sha]);
  await q('UPDATE reader_pages SET filename=\'old-writer.webp\' WHERE id=$1',[pending]);
  await assert.rejects(q('UPDATE reader_pages SET storage_id=\'media-a\' WHERE id=$1',[local]),/immutable reader edition/);
  const remote=randomUUID(),key='reader-objects/work/page.webp',version='3/L4k+opaque_version==';
  await assert.rejects(q(oldInsert,[remote,draft,3,key,version,sha]),{code:'23514'});
  const insert="INSERT INTO reader_pages(id,edition_id,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime,storage_id) VALUES($1,$2,3,'page.webp','READY',$3,$4,$5,10,10,10,'image/webp',$6)";
  for(const [k,v,id] of [[key,version,'BAD'],[key,version,'reader-local-test-db'],['legacy/page',version,'media-a'],['reader-objects/../page',version,'media-a'],[key,'null','media-a']])await assert.rejects(q(insert,[remote,draft,k,v,sha,id]),{code:'23514'});
  await q(insert,[remote,draft,key,version,sha,'media-a']);assert.deepEqual((await q('SELECT storage_id,asset_key,version_id FROM reader_pages WHERE id=$1',[remote])).rows[0],{storage_id:'media-a',asset_key:key,version_id:version});
  await assert.rejects(q('UPDATE reader_pages SET storage_id=NULL WHERE id=$1',[remote]),{code:'23514'});
  const clone=randomUUID();await q('INSERT INTO reader_editions(id,comic_id,created_by) VALUES($1,$2,$3)',[clone,comic,user]);
  const cloneOld='INSERT INTO reader_pages(id,edition_id,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime,logical_page_id) SELECT gen_random_uuid(),$1,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime,logical_page_id FROM reader_pages WHERE id=$2';
  await assert.rejects(q(cloneOld,[clone,remote]),{code:'23514'});await q(cloneOld,[clone,local]);
  const thumb='reader-thumbnails/work/page.webp',thumbVer='thumb+/=',thumbSha='c'.repeat(64);
  assert.equal(after[64].hash,createHash('sha256').update(readFileSync('drizzle/0064_reader_thumbnail_locator.sql')).digest('hex'));
  await assert.rejects(q('UPDATE reader_pages SET thumbnail_key=$2 WHERE id=$1',[remote,thumb]),{code:'23514'});
  const setThumb='UPDATE reader_pages SET thumbnail_key=$2,thumbnail_version_id=$3,thumbnail_sha256=$4,thumbnail_bytes=$5 WHERE id=$1';
  for(const [k,v,h,n] of [[key,thumbVer,thumbSha,10],[thumb,'null',thumbSha,10],[thumb,thumbVer,'bad',10],[thumb,thumbVer,thumbSha,262145]])await assert.rejects(q(setThumb,[remote,k,v,h,n]),{code:'23514'});
  await assert.rejects(q(setThumb,[pending,thumb,thumbVer,thumbSha,10]),{code:'23514'});
  await q(setThumb,[remote,thumb,thumbVer,thumbSha,10]);
  const fields='thumbnail_key,thumbnail_version_id,thumbnail_sha256,thumbnail_bytes';
  const cloneNew='INSERT INTO reader_pages(id,edition_id,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime,logical_page_id,storage_id,'+fields+') SELECT gen_random_uuid(),$1,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime,logical_page_id,storage_id,'+fields+' FROM reader_pages WHERE id=$2 RETURNING '+fields;
  assert.deepEqual((await q(cloneNew,[clone,remote])).rows[0],{thumbnail_key:thumb,thumbnail_version_id:thumbVer,thumbnail_sha256:thumbSha,thumbnail_bytes:10});
  await assert.rejects(q('UPDATE reader_pages SET thumbnail_key=NULL WHERE id=$1',[remote]),{code:'23514'});
  await q("UPDATE reader_editions SET state='PUBLISHED' WHERE id=$1",[clone]);
  await assert.rejects(q("UPDATE reader_pages SET thumbnail_sha256=$2 WHERE edition_id=$1 AND storage_id IS NOT NULL",[clone,sha]),/immutable reader edition/);
  await q('UPDATE reader_pages SET status=\'PENDING\',storage_id=NULL,thumbnail_key=NULL,thumbnail_version_id=NULL,thumbnail_sha256=NULL,thumbnail_bytes=NULL,asset_key=NULL,version_id=NULL,sha256=NULL,bytes=NULL,width=NULL,height=NULL,mime=NULL,logical_page_id=gen_random_uuid() WHERE id=$1',[remote]);
  assert.equal((await q('SELECT storage_id,thumbnail_key,thumbnail_version_id,thumbnail_sha256,thumbnail_bytes FROM reader_pages WHERE id=$1',[remote])).rows[0].storage_id,null);
  assert.deepEqual((await q('SELECT '+fields+' FROM reader_pages WHERE id=$1',[remote])).rows[0],{thumbnail_key:null,thumbnail_version_id:null,thumbnail_sha256:null,thumbnail_bytes:null});
 } finally {await pool?.end();if(created)await root.query('DROP DATABASE "'+name+'"');await root.end();rmSync(folder,{recursive:true,force:true});}
});
