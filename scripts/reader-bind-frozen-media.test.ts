import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {drizzle} from 'drizzle-orm/node-postgres';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import {MemoryStorageProvider} from '../src/modules/storage/memory-provider';
import {StorageRegistry} from '../src/modules/storage/registry';
import type {ObjectRef,StorageProvider} from '../src/modules/storage/contracts';
import {bindFrozenMediaBatch} from '../src/modules/reader/bind-frozen-media';

const target=new URL(process.env.PRESENTATION_TEST_DATABASE_URL??'');
if(target.protocol!=='postgresql:'||process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!=='Flawden/comic-diary'||target.hostname!=='127.0.0.1'||target.port!=='5432'||target.username!=='comic_diary_ci'||target.pathname!=='/comic_diary_release'||target.search||target.hash)throw Error('Refused non-disposable CI target');

test('frozen bindings: trusted read-back, atomic writes, retries, shared locator and migrated pointer',async()=>{
 const root=new Pool({connectionString:target.href}),name='media_bind_'+randomUUID().replaceAll('-','');let pool:Pool|undefined,created=false;
 try {
  assert.equal((await root.query("SELECT current_setting('server_version_num')::int/10000 n")).rows[0].n,17);
  await root.query('CREATE DATABASE "'+name+'"');created=true;const child=new URL(target);child.pathname='/'+name;
  const p=new Pool({connectionString:child.href});pool=p;const q=p.query.bind(p);
  await migrate(drizzle(p),{migrationsFolder:'drizzle'});
  const user=(await q("INSERT INTO users(email,password_hash,role,email_verified_at) VALUES('bind-worker@example.invalid','untouched','ADMIN',now()) RETURNING id")).rows[0].id;
  const comic=(await q("INSERT INTO comics(slug,title) VALUES('bind-worker','Bind worker') RETURNING id")).rows[0].id;
  await q("INSERT INTO comic_reading_settings(comic_id,mode,total_pages,revision) VALUES($1,'WHOLE',1,1)",[comic]);
  const mem=new MemoryStorageProvider('media-a');let reads=0;
  const provider:StorageProvider={id:mem.id,async put(){throw Error('unexpected write');},async read(ref){reads++;return mem.read(ref);}};
  const registry=new StorageRegistry([provider]);
  const full=await mem.put({key:'reader-objects/page.webp',contentType:'image/webp',bytes:Buffer.from('page bytes')});
  const thumb=await mem.put({key:'reader-thumbnails/page.webp',contentType:'image/webp',bytes:Buffer.from('thumb bytes')});
  const add=async(ref:ObjectRef,t?:ObjectRef,state='PUBLISHED')=>{
   const edition=randomUUID(),page=randomUUID();
   await q('INSERT INTO reader_editions(id,comic_id,created_by) VALUES($1,$2,$3)',[edition,comic,user]);
   await q("INSERT INTO reader_pages(id,edition_id,position,filename,status,asset_key,version_id,sha256,bytes,width,height,mime,storage_id) VALUES($1,$2,1,'page.webp','READY',$3,$4,$5,$6,10,10,$7,$8)",[page,edition,ref.key,ref.versionId,ref.sha256,ref.bytes,ref.contentType,ref.storageId]);
   if(t)await q('UPDATE reader_pages SET thumbnail_key=$2,thumbnail_version_id=$3,thumbnail_sha256=$4,thumbnail_bytes=$5 WHERE id=$1',[page,t.key,t.versionId,t.sha256,t.bytes]);
   if(state!=='DRAFT')await q('UPDATE reader_editions SET state=$2,manifest_sha=$3 WHERE id=$1',[edition,state,'b'.repeat(64)]);
   return {page,edition};
  };
  const a=await add(full,thumb),b=await add(full,thumb,'RETIRED'),draft=await add(full,thumb,'DRAFT');
  const snapshot=async(tables:string[])=>Promise.all(tables.map(t=>q(`SELECT to_jsonb(x) AS row FROM ${t} x ORDER BY to_jsonb(x)::text`).then(r=>r.rows)));
  const history=['reader_pages','reader_editions','reader_progress','reader_cursors'];
  const media=['media_contents','media_placements','media_active_placements','reader_page_media_bindings'];
  const before=await snapshot(history),empty=await snapshot(media);
  await assert.rejects(bindFrozenMediaBatch(p,registry,[a.page,a.page],100),/STORAGE_INVALID/);
  await assert.rejects(bindFrozenMediaBatch(p,registry,[randomUUID()],100),/STORAGE_INTEGRITY/);
  await assert.rejects(bindFrozenMediaBatch(p,registry,[draft.page],100),/STORAGE_INVALID/);
  await assert.rejects(bindFrozenMediaBatch(p,registry,[a.page],1),/STORAGE_QUOTA/);
  assert.equal(reads,0);
  const bad:StorageProvider={id:mem.id,async put(){throw Error('unexpected write');},async read(ref){if(ref.key===thumb.key)throw Error('unavailable');return mem.read(ref);}};
  await assert.rejects(bindFrozenMediaBatch(p,new StorageRegistry([bad]),[a.page],100),/unavailable/);
  assert.deepEqual(await snapshot(media),empty);
  // Fail after the full binding was written. Rollback must undo all four tables.
  await q("CREATE FUNCTION reject_test_thumb() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.variant='THUMB' THEN RAISE EXCEPTION 'injected test error'; END IF; RETURN NEW; END $$");
  await q('CREATE TRIGGER reject_test_thumb BEFORE INSERT ON reader_page_media_bindings FOR EACH ROW EXECUTE FUNCTION reject_test_thumb()');
  await assert.rejects(bindFrozenMediaBatch(p,registry,[a.page],100),/injected test error/);
  assert.deepEqual(await snapshot(media),empty);
  await q('DROP TRIGGER reject_test_thumb ON reader_page_media_bindings');await q('DROP FUNCTION reject_test_thumb()');
  assert.deepEqual(await bindFrozenMediaBatch(p,registry,[a.page],100),{createdBindings:2,reusedBindings:0,verifiedObjects:2,verifiedBytes:full.bytes+thumb.bytes});
  const first=await snapshot(media),oldReads=reads;
  assert.deepEqual(await bindFrozenMediaBatch(p,registry,[a.page],100),{createdBindings:0,reusedBindings:2,verifiedObjects:2,verifiedBytes:full.bytes+thumb.bytes});
  assert.equal(reads-oldReads,2);assert.deepEqual(await snapshot(media),first);
  // Across batches, a clone shares the exact origin, never a SHA-only alias.
  assert.equal((await bindFrozenMediaBatch(p,registry,[b.page],100)).createdBindings,2);
  const bindings=await q('SELECT variant,count(DISTINCT content_id)::int n,count(*)::int total FROM reader_page_media_bindings GROUP BY variant ORDER BY variant');
  assert.deepEqual(bindings.rows,[{variant:'FULL',n:1,total:2},{variant:'THUMB',n:1,total:2}]);
  const origin=(await q("SELECT * FROM media_placements WHERE object_key=$1",[full.key])).rows[0],replica=randomUUID();
  await q(`INSERT INTO media_placements(id,content_id,storage_id,object_key,version_id,sha256,bytes,mime,verified_at,verification_id) VALUES($1,$2,'media-b','replica/page.webp','v2',$3,$4,$5,now(),$6)`,[replica,origin.content_id,full.sha256,full.bytes,full.contentType,randomUUID()]);
  await q('UPDATE media_active_placements SET placement_id=$2,revision=revision+1 WHERE content_id=$1',[origin.content_id,replica]);
  const afterMove=await snapshot(media);
  await bindFrozenMediaBatch(p,registry,[a.page,b.page],100);assert.deepEqual(await snapshot(media),afterMove);
  assert.deepEqual(await snapshot(history),before);
  // A conflicting frozen reference OUTSIDE the selected batch blocks writes.
  const conflict=await add({...full,sha256:'f'.repeat(64)});
  await assert.rejects(bindFrozenMediaBatch(p,registry,[a.page],100),/STORAGE_INTEGRITY/);
  assert.deepEqual(await snapshot(media),afterMove);assert.ok(conflict.page);
  // Same hash, different physical version remains independent. Concurrent attempts
  // may fail closed; every retry reads actual bytes and cannot create duplicates.
  const next=await mem.put({key:full.key,contentType:full.contentType,bytes:Buffer.from('page bytes')});
  const c=await add(next);
  const results=await Promise.allSettled([bindFrozenMediaBatch(p,registry,[c.page],100),bindFrozenMediaBatch(p,registry,[c.page],100)]);
  assert.ok(results.some(r=>r.status==='fulfilled'));
  assert.equal((await bindFrozenMediaBatch(p,registry,[c.page],100)).reusedBindings,1);
  assert.equal((await q('SELECT count(*)::int n FROM media_contents WHERE sha256=$1',[full.sha256])).rows[0].n,2);
  assert.equal((await q('SELECT count(*)::int n FROM reader_page_media_bindings WHERE page_id=$1',[c.page])).rows[0].n,1);
 } finally {await pool?.end();if(created)await root.query('DROP DATABASE "'+name+'"');await root.end();}
});
