import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile, symlink, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_MEDIA_OBJECT_BYTES, StorageError, type ObjectRef, type StorageProvider } from './contracts';
import { MemoryStorageProvider } from './memory-provider';
import { FilesystemStorageProvider } from './filesystem-provider';
import { StorageRegistry } from './registry';
const input = (bytes = Buffer.from('page')) => ({ key: 'works/1/page.webp', contentType: 'image/webp' as const, bytes });
const code = (expected: string) => (e: unknown) => e instanceof StorageError && e.code === expected;
async function contract(provider: StorageProvider) {
  const data = Buffer.from('page'); const one = await provider.put(input(data));
  data.fill(0);
  const two = await provider.put(input(Buffer.from('new')));
  assert.notEqual(one.versionId, two.versionId);
  const first = await provider.read(one); assert.equal(Buffer.from(first).toString(), 'page');
  first.fill(0); assert.equal(Buffer.from(await provider.read(one)).toString(), 'page');
  assert.equal(Buffer.from(await provider.read(two)).toString(), 'new');
  await assert.rejects(provider.read({...one, storageId: 'other'}), code('invalid'));
  await assert.rejects(provider.read({...one, key:'other/page.webp'}), code('not_found'));
  await assert.rejects(provider.read({...one, sha256:'0'.repeat(64)}), code('integrity'));
  await assert.rejects(provider.read({...one, versionId:'null'}), code('invalid'));
  await assert.rejects(provider.read({...one, versionId:'opaque+/=version'}), code('not_found'));
  for (const key of ['../page','/page','works//page','works\\page','a/..','a/.','a/%2e%2e']) await assert.rejects(provider.put({...input(),key}), code('invalid'));
  await assert.rejects(provider.put(input(Buffer.alloc(0))), code('invalid'));
  await assert.rejects(provider.put(input(Buffer.alloc(MAX_MEDIA_OBJECT_BYTES+1))), code('invalid'));
  await assert.rejects(provider.put({...input(),contentType:'image/svg+xml' as 'image/webp'}), code('invalid'));
  const versions=await Promise.all(Array.from({length:16},()=>provider.put(input())));
  assert.equal(new Set(versions.map(v=>v.versionId)).size,16);
}
test('memory: immutable version contract, bounds, isolated copies', async()=>contract(new MemoryStorageProvider('test-memory')));
test('memory: hard quota rejects write without changing stored data',async()=>{
  const p=new MemoryStorageProvider('test-memory',4); const ref=await p.put(input());
  await assert.rejects(p.put(input()),code('quota')); assert.equal(Buffer.from(await p.read(ref)).toString(),'page');
});
test('filesystem: same version contract, read after recreation',async()=>{
  const root=await mkdtemp(join(tmpdir(),'drac-media-'));
  try {const p=await FilesystemStorageProvider.create('test-fs',root); await contract(p);
    const ref=await p.put(input()); const recreated=await FilesystemStorageProvider.create('test-fs',root);
    assert.equal(Buffer.from(await recreated.read(ref)).toString(),'page');
  } finally {await rm(root,{recursive:true,force:true});}
});
test('filesystem: detects tampering, refuses symlinks',async()=>{
  const root=await mkdtemp(join(tmpdir(),'drac-media-'));
  try {const p=await FilesystemStorageProvider.create('test-fs',root); const ref=await p.put(input());
    const file=join(root,(await readdir(root))[0]); await writeFile(file,'evil'); await assert.rejects(p.read(ref),code('integrity'));
    await rm(file); await symlink('/dev/null',file); await assert.rejects(p.read(ref),code('unavailable'));
  } finally {await rm(root,{recursive:true,force:true});}
});
test('filesystem: refuses non-private root',async()=>{
  const root=await mkdtemp(join(tmpdir(),'drac-media-'));
  try {await chmod(root,0o755); await assert.rejects(FilesystemStorageProvider.create('test-fs',root),code('invalid'));}
  finally {await rm(root,{recursive:true,force:true});}
});
test('registry: verified copy to distinct provider keeps source',async()=>{
  const a=new MemoryStorageProvider('source'),b=new MemoryStorageProvider('destination'); const r=new StorageRegistry([a,b]);
  const original=await a.put(input()); const copied=await r.copyVerified(original,b.id);
  assert.equal(copied.storageId,b.id); assert.equal(copied.sha256,original.sha256); assert.notEqual(copied.versionId,original.versionId);
  assert.deepEqual(await r.read(original),await r.read(copied));
  await assert.rejects(r.copyVerified(original,a.id),code('invalid'));
  await assert.rejects(r.read({...original,storageId:'absent'}),code('unknown_storage'));
  assert.throws(()=>new StorageRegistry([a,a]),code('invalid'));
});
test('registry: corrupt source or destination never yields accepted copy',async()=>{
  const a=new MemoryStorageProvider('source'),b=new MemoryStorageProvider('destination'); const ref=await a.put(input());
  const corrupt={id:b.id,put:b.put.bind(b),read:async()=>Buffer.from('evil')};
  await assert.rejects(new StorageRegistry([a,corrupt]).copyVerified(ref,b.id),code('integrity'));
  const broken={id:a.id,put:a.put.bind(a),read:async(_ref:ObjectRef)=>Buffer.from('evil')};
  await assert.rejects(new StorageRegistry([broken,b]).copyVerified(ref,b.id),code('integrity'));
  assert.equal(Buffer.from(await a.read(ref)).toString(),'page');
});
