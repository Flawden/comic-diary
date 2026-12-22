import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createLocalReaderStorage, localPageRef, LOCAL_READER_STORAGE, putReaderPage, readReaderPage } from './asset-storage';
import { StorageRegistry } from '../storage/registry';
import { MemoryStorageProvider } from '../storage/memory-provider';
import { MAX_MEDIA_OBJECT_BYTES } from '../storage/contracts';
function fixture() {
  const rows = new Map<string, Buffer>();
  let reads = 0;
  const registry = createLocalReaderStorage({
    async insert(id, bytes) { assert.ok(!rows.has(id)); rows.set(id, Buffer.from(bytes)); },
    async read(id, n) { reads++; const data = rows.get(id); return data?.length === n ? Buffer.from(data) : undefined; },
  });
  return { rows, registry, reads: () => reads };
}
test('legacy page round trip preserves exact key/version/hash and cloned page identity', async () => {
  const { registry, rows } = fixture(); const key = randomUUID(), bytes = Buffer.from('page');
  const ref = await putReaderPage(registry, LOCAL_READER_STORAGE, key, bytes, 'image/webp');
  const row = { id: randomUUID(), asset_key: key, version_id: ref.versionId, sha256: ref.sha256, bytes: ref.bytes, mime: ref.contentType };
  assert.deepEqual(localPageRef(row), ref);
  assert.deepEqual(await readReaderPage(registry, localPageRef(row)), { bytes, mime: 'image/webp' });
  const other = await putReaderPage(registry, LOCAL_READER_STORAGE, key, Buffer.from('replacement'), 'image/webp');
  assert.notEqual(other.versionId, ref.versionId); assert.equal(rows.size, 2);
  assert.deepEqual((await readReaderPage(registry, ref)).bytes, bytes);
});
test('unknown version, wrong length and same-size corruption fail closed', async () => {
  const { registry, rows } = fixture();
  const ref = await putReaderPage(registry, LOCAL_READER_STORAGE, randomUUID(), Buffer.from('abc'), 'image/png');
  await assert.rejects(readReaderPage(registry, {...ref, versionId: randomUUID()}), /STORAGE_NOT_FOUND/);
  await assert.rejects(readReaderPage(registry, {...ref, bytes: 2}), /STORAGE_NOT_FOUND/);
  rows.set(ref.versionId, Buffer.from('xyz'));
  await assert.rejects(readReaderPage(registry, ref), /STORAGE_INTEGRITY/);
});
test('invalid legacy metadata and non-local identities are rejected before byte reads', async () => {
  const f = fixture(); const ref = await putReaderPage(f.registry, LOCAL_READER_STORAGE, randomUUID(), Buffer.from('a'), 'image/jpeg');
  const n = f.reads();
  const row = { asset_key: ref.key, version_id: ref.versionId, sha256: ref.sha256, bytes: ref.bytes, mime: ref.contentType };
  for (const change of [{ asset_key: '../secret' }, { version_id: 'opaque-s3-id' }, { bytes: null }, { bytes: MAX_MEDIA_OBJECT_BYTES + 1 }, { mime: 'image/svg+xml' }, {sha256:'bad'}]) assert.throws(() => localPageRef({...row, ...change}), /STORAGE_INVALID/);
  await assert.rejects(readReaderPage(f.registry, {...ref, storageId:'remote'}), /STORAGE_UNKNOWN_STORAGE/);
  assert.equal(f.reads(), n);
});
test('reader operations can use another provider through the same contract', async () => {
  const registry = new StorageRegistry([new MemoryStorageProvider('reader-test')]);
  const bytes = Buffer.from('abc'); const ref = await putReaderPage(registry, 'reader-test', 'comic/page.webp', bytes, 'image/webp');
  assert.deepEqual((await readReaderPage(registry, ref)).bytes, bytes);
  await assert.rejects(putReaderPage(registry,'reader-test','comic/page.svg',bytes,'image/svg+xml'), /STORAGE_INVALID/);
});
test('read-back failure prevents a successful upload result', async () => {
  const registry = createLocalReaderStorage({ async insert() {}, async read() { return Buffer.from('bad'); } });
  await assert.rejects(putReaderPage(registry,LOCAL_READER_STORAGE,randomUUID(),Buffer.from('abc'),'image/png'), /STORAGE_INTEGRITY/);
});

test('provider locator preserves opaque version and exact storage identity; no legacy fallback', async () => {
  const { providerPageRef, requireLegacyPage } = await import('./asset-storage');
  const row = {storage_id:'media-a',asset_key:'reader-objects/work/page.webp',version_id:'3/L4k+opaque_version==',sha256:'a'.repeat(64),bytes:10,mime:'image/webp'};
  assert.deepEqual(providerPageRef(row), {storageId:'media-a',key:row.asset_key,versionId:row.version_id,sha256:row.sha256,bytes:10,contentType:'image/webp'});
  assert.throws(()=>localPageRef(row), /STORAGE_INVALID/);
  assert.throws(()=>requireLegacyPage({...row,storage_id:null}), /STORAGE_INVALID/);
  assert.doesNotThrow(()=>requireLegacyPage({storage_id:null,asset_key:'fixture/fireplace-v1'}));
  for(const change of [{storage_id:null},{storage_id:'reader-local-test-db'},{storage_id:'BAD'},{asset_key:'legacy/file'},{asset_key:'reader-objects/../file'},{version_id:'null'},{bytes:0}]) assert.throws(()=>providerPageRef({...row,...change}), /STORAGE_INVALID/);
});
