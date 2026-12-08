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

test('0064 to 0065: immutable history, verified placement metadata and concurrent CAS',async()=>{
 const root=new Pool({connectionString:target.href}),name='media_placement_'+randomUUID().replaceAll('-',''),folder=mkdtempSync(join(tmpdir(),'media-placement-'));let pool:Pool|undefined,created=false;
 try {
  assert.equal((await root.query("SELECT current_setting('server_version_num')::int/10000 n")).rows[0].n,17);
  await root.query('CREATE DATABASE "'+name+'"');created=true;const child=new URL(target);child.pathname='/'+name;pool=new Pool({connectionString:child.href});const q=pool.query.bind(pool),db=drizzle(pool);
  const journal=JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')),base={...journal,entries:journal.entries.filter((e:{idx:number})=>e.idx<=64)};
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
  await q("UPDATE reader_editions SET state='PUBLISHED',manifest_sha=$2 WHERE id=$1",[published,manifest]);
  await q("UPDATE reader_editions SET state='RETIRED',manifest_sha=$2 WHERE id=$1",[retired,manifest]);
  await q('UPDATE comic_reading_settings SET published_reader_edition_id=$1 WHERE comic_id=$2',[published,comic]);
  await q('INSERT INTO reader_progress(user_id,edition_id,completed,revision) VALUES($1,$2,1,1)',[user,published]);
  await q("INSERT INTO reader_cursors(user_id,edition_id,page_id,page_offset,mode) VALUES($1,$2,$3,0.5,'vertical')",[user,published,legacy]);
  const snapshot=async()=>Promise.all(['reader_pages','reader_editions','comic_reading_settings','reader_progress','reader_cursors'].map(t=>q(`SELECT to_jsonb(x) AS row FROM ${t} x ORDER BY to_jsonb(x)::text`).then(r=>r.rows)));
  const before=await snapshot(),history=(await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  await migrate(db,{migrationsFolder:'drizzle'});assert.deepEqual(await snapshot(),before);
  const after=(await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  assert.deepEqual(after.slice(0,65),history);assert.equal(after.length,journal.entries.length);assert.equal(after[65].hash,createHash('sha256').update(readFileSync('drizzle/0065_media_placement_foundation.sql')).digest('hex'));
  await migrate(db,{migrationsFolder:'drizzle'});assert.deepEqual((await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows,after);
  for(const table of ['media_contents','media_placements','media_active_placements'])assert.equal((await q(`SELECT count(*)::int n FROM ${table}`)).rows[0].n,0);
  await assert.rejects(q('UPDATE reader_pages SET asset_key=$2 WHERE id=$1',[legacy,randomUUID()]),/immutable reader edition/);
  const a=randomUUID(),b=randomUUID(),p1=randomUUID(),p2=randomUUID(),p3=randomUUID(),foreign=randomUUID();
  const content='INSERT INTO media_contents(id,sha256,bytes,mime) VALUES($1,$2,$3,$4)';
  await assert.rejects(q(content,[a,'bad',10,'image/webp']),{code:'23514'});
  await assert.rejects(q(content,[a,sha,12582913,'image/webp']),{code:'23514'});
  await q(content,[a,sha,10,'image/webp']);await q(content,[b,sha,10,'image/webp']); // same hash does not imply shared identity
  const insert='INSERT INTO media_placements(id,content_id,storage_id,object_key,version_id,sha256,bytes,mime,verified_at,verification_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)';
  const values=(id:string,c:string,storage:string,key='reader-objects/work/page.webp',version='opaque+/=',h=sha,n=10,m='image/webp',verified:Date|null=new Date())=>[id,c,storage,key,version,h,n,m,verified,randomUUID()];
  for(const v of [values(p1,a,'media-a','../page'),values(p1,a,'media-a','safe','null'),values(p1,a,'reader-local-test-db')])await assert.rejects(q(insert,v),{code:'23514'});
  await assert.rejects(q(insert,values(p1,a,'media-a','safe','v',sha,10,'image/webp',null)),{code:'23502'});
  for(const v of [values(p1,a,'media-a','safe','v','d'.repeat(64)),values(p1,a,'media-a','safe','v',sha,11),values(p1,a,'media-a','safe','v',sha,10,'image/png')])await assert.rejects(q(insert,v),{code:'23503'});
  await q(insert,values(p1,a,'media-a'));await q(insert,values(p2,a,'media-b'));await q(insert,values(p3,a,'media-c'));
  await assert.rejects(q(insert,values(foreign,b,'media-a')),{code:'23505'});
  await q(insert,values(foreign,b,'media-d'));
  const activate='INSERT INTO media_active_placements(content_id,placement_id,revision) VALUES($1,$2,$3)';
  await assert.rejects(q(activate,[a,foreign,1]),{code:'23503'});
  await assert.rejects(q(activate,[a,randomUUID(),1]),{code:'23503'});
  await assert.rejects(q(activate,[a,p1,2]),{code:'23514'});
  await q(activate,[a,p1,1]);
  await assert.rejects(q('UPDATE media_contents SET sha256=$2 WHERE id=$1',[a,'e'.repeat(64)]),{code:'23514'});
  await assert.rejects(q('UPDATE media_placements SET storage_id=$2 WHERE id=$1',[p1,'media-e']),{code:'23514'});
  await assert.rejects(q('DELETE FROM media_placements WHERE id=$1',[p1]),{code:'23514'});
  await assert.rejects(q('DELETE FROM media_contents WHERE id=$1',[a]),{code:'23514'});
  await assert.rejects(q('DELETE FROM media_active_placements WHERE content_id=$1',[a]),{code:'23514'});
  await assert.rejects(q('UPDATE media_active_placements SET placement_id=$2,revision=revision+1 WHERE content_id=$1',[a,foreign]),{code:'23503'});
  await assert.rejects(q('UPDATE media_active_placements SET placement_id=$2 WHERE content_id=$1',[a,p2]),{code:'23514'});
  const cas='UPDATE media_active_placements SET placement_id=$2,revision=revision+1 WHERE content_id=$1 AND revision=$3 RETURNING placement_id,revision';
  const results=await Promise.all([q(cas,[a,p2,1]),q(cas,[a,p3,1])]);assert.equal(results.reduce((n,r)=>n+(r.rowCount??0),0),1);
  const winner=(await q('SELECT placement_id,revision FROM media_active_placements WHERE content_id=$1',[a])).rows[0];assert.ok([p2,p3].includes(winner.placement_id));assert.equal(winner.revision,2);
  assert.equal((await q(cas,[a,p1,1])).rowCount,0); // stale retry
  assert.equal((await q(cas,[a,p1,2])).rowCount,1); // rollback via a new revision
  assert.deepEqual((await q('SELECT placement_id,revision FROM media_active_placements WHERE content_id=$1',[a])).rows[0],{placement_id:p1,revision:3});
  assert.deepEqual(await snapshot(),before);
 } finally {await pool?.end();if(created)await root.query('DROP DATABASE "'+name+'"');await root.end();rmSync(folder,{recursive:true,force:true});}
});
