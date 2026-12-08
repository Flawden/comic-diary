import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorageProvider } from '../storage/memory-provider';
import { StorageRegistry } from '../storage/registry';
import { StorageError, type StorageProvider, type ObjectRef } from '../storage/contracts';
import { planFrozenMedia, verifyFrozenMedia, type FrozenMediaRow } from './verify-frozen-media';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function row(ref: ObjectRef, n = 1): FrozenMediaRow {
  return { page_id: id(n), edition_id: id(n + 100), edition_state: 'PUBLISHED', status: 'READY',
    storage_id: ref.storageId, asset_key: ref.key, version_id: ref.versionId, sha256: ref.sha256, bytes: ref.bytes, mime: ref.contentType };
}
async function fixture() {
  const mem = new MemoryStorageProvider('media-a');
  const ref = await mem.put({key:'reader-objects/page',contentType:'image/png',bytes:Buffer.from('original')});
  const thumb = await mem.put({key:'reader-thumbnails/page',contentType:'image/webp',bytes:Buffer.from('thumb')});
  let reads = 0;
  const provider: StorageProvider = {id: mem.id, async put(){throw new Error('unexpected write');}, async read(ref){reads++;return mem.read(ref);}};
  return {mem, ref, thumb, registry: new StorageRegistry([provider]), reads: () => reads};
}
test('shared version is read once; independent full and thumbnail bindings; retry rereads', async () => {
  const f = await fixture();
  const a = {...row(f.ref),thumbnail_key:f.thumb.key,thumbnail_version_id:f.thumb.versionId,thumbnail_sha256:f.thumb.sha256,thumbnail_bytes:f.thumb.bytes};
  const b = {...a,page_id:id(2),edition_id:id(102),edition_state:'RETIRED'};
  const results = await verifyFrozenMedia(f.registry,[a,b],100);
  assert.equal(results.length,2); assert.equal(f.reads(),2);
  assert.deepEqual(results.map(r=>r.group.members.map(m=>m.variant)),[['FULL','FULL'],['THUMB','THUMB']]);
  assert.deepEqual(results[0].group.members.map(m=>m.pageId),[id(1),id(2)]);
  assert.ok(Object.isFrozen(results[0].group.members));
  await verifyFrozenMedia(f.registry,[a,b],100); assert.equal(f.reads(),4);
});
test('same SHA on different physical versions is not deduplicated',async()=>{
  const f=await fixture(); const second=await f.mem.put({key:f.ref.key,contentType:f.ref.contentType,bytes:Buffer.from('original')});
  assert.equal(second.sha256,f.ref.sha256); assert.notEqual(second.versionId,f.ref.versionId);
  const p=planFrozenMedia([row(f.ref),row(second,2)],100);
  assert.equal(p.groups.length,2); assert.equal(p.bytes,2*f.ref.bytes);
  await verifyFrozenMedia(f.registry,[row(f.ref),row(second,2)],100); assert.equal(f.reads(),2);
});
test('conflicting metadata on shared locator blocks all reads',async()=>{
  const f=await fixture();
  for(const change of [{sha256:'f'.repeat(64)},{bytes:99},{mime:'image/jpeg'}])
    await assert.rejects(verifyFrozenMedia(f.registry,[row(f.ref),{...row(f.ref,2),...change}],1000),/STORAGE_INTEGRITY/);
  assert.equal(f.reads(),0);
});
test('legacy, drafts, incomplete thumb, duplicate page and invalid ids fail closed',async()=>{
  const f=await fixture(), a=row(f.ref);
  for(const b of [{...a,storage_id:null},{...a,edition_state:'DRAFT'},{...a,status:'PENDING'},{...a,thumbnail_key:f.thumb.key},{...a,page_id:'bad'}])
    await assert.rejects(verifyFrozenMedia(f.registry,[b],100),/STORAGE_INVALID/);
  await assert.rejects(verifyFrozenMedia(f.registry,[a,a],100),/STORAGE_INVALID/);
  assert.equal(f.reads(),0);
});
test('bounds and unknown provider rejected before I/O',async()=>{
  const f=await fixture();
  await assert.rejects(verifyFrozenMedia(f.registry,[row(f.ref)],f.ref.bytes-1),/STORAGE_QUOTA/);
  await assert.rejects(verifyFrozenMedia(f.registry,Array.from({length:65},(_,i)=>row(f.ref,i+1)),100),/STORAGE_INVALID/);
  await assert.rejects(verifyFrozenMedia(f.registry,[row(f.ref),{...row(f.ref,2),storage_id:'media-b'}],100),/STORAGE_UNKNOWN_STORAGE/);
  assert.equal(f.reads(),0);
});
test('missing or corrupted exact version produces no successful batch',async()=>{
  const f=await fixture();
  await assert.rejects(verifyFrozenMedia(f.registry,[row(f.ref),{...row(f.ref,2),version_id:'missing'}],100),/STORAGE_NOT_FOUND/);
  const corrupt:StorageProvider={id:f.mem.id,async put(){throw new Error('unexpected write');},async read(){return Buffer.from('corrupt!');}};
  await assert.rejects(verifyFrozenMedia(new StorageRegistry([corrupt]),[row(f.ref)],100),/STORAGE_INTEGRITY/);
});
test('batch reads sequentially and snapshots rows before await; failure cannot trigger fallback',async()=>{
  const f=await fixture(); let active=0, peak=0, calls=0;
  const a=row(f.ref), b={...row(f.ref,2),version_id:'missing'};
  const provider:StorageProvider={id:f.mem.id,async put(){throw new Error('unexpected write');},async read(ref){
    active++;peak=Math.max(peak,active);calls++;
    try {await Promise.resolve(); if(ref.versionId==='missing')throw new StorageError('unavailable');return f.mem.read(ref);}
    finally{active--;}
  }};
  const result=verifyFrozenMedia(new StorageRegistry([provider]),[a,b],100);
  b.version_id=f.ref.versionId;
  await assert.rejects(result,/STORAGE_UNAVAILABLE/);assert.equal(calls,2);assert.equal(peak,1);
});
