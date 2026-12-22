import test from 'node:test';
import assert from 'node:assert/strict';
import { StorageError, type ObjectRef } from './contracts';
import { S3StorageProvider, type S3Transport } from './s3-provider';
import { StorageRegistry } from './registry';
import { MemoryStorageProvider } from './memory-provider';
const input = (data = 'page') => ({ key: 'works/1/page.webp', contentType: 'image/webp' as const, bytes: Buffer.from(data) });
const code = (expected: string) => (error: unknown) => error instanceof StorageError && error.code === expected;
class FakeTransport implements S3Transport {
  objects = new Map<string, Parameters<S3Transport['put']>[0]>();
  gets: Parameters<S3Transport['get']>[0][] = [];
  signed: { input: Parameters<S3Transport['signGet']>[0]; ttl: number }[] = [];
  closed = 0;
  async put(item: Parameters<S3Transport['put']>[0]) {
    const versionId = `opaque+/=${this.objects.size+1}`;
    this.objects.set(versionId, { ...item, bytes: Buffer.from(item.bytes) });
    return { versionId };
  }
  async get(item: Parameters<S3Transport['get']>[0]) {
    this.gets.push(item);
    const data = this.objects.get(item.versionId);
    if (!data || data.key !== item.key) throw new StorageError('not_found');
    return { versionId: item.versionId, contentType: data.contentType, contentLength: data.bytes.length,
      sha256: data.sha256, body: (async function* () { yield data.bytes.subarray(0, 1); yield data.bytes.subarray(1); })(),
      close: () => { this.closed++; } };
  }
  async signGet(item: Parameters<S3Transport['signGet']>[0], ttl: number) {
    this.signed.push({input:item, ttl}); return 'https://example.invalid/signed';
  }
}
test('S3 immutable version and signed read use exact opaque identity', async () => {
  const t = new FakeTransport(); const p = new S3StorageProvider('s3-test', t);
  const data = input(); const pending = p.put(data); data.bytes.fill(0);
  const first = await pending; const second = await p.put(input('new'));
  assert.notEqual(first.versionId, second.versionId);
  assert.equal(Buffer.from(await p.read(first)).toString(), 'page');
  assert.equal(Buffer.from(await p.read(second)).toString(), 'new');
  assert.equal(t.closed, 4);
  assert.equal((await p.signRead(first)).expiresInSeconds, 120);
  assert.deepEqual(t.signed, [{input:{key:first.key,versionId:first.versionId,contentType:first.contentType},ttl:120}]);
  await assert.rejects(p.signRead({...first, storageId:'other'}),code('invalid'));
  await assert.rejects(p.read({...first, versionId:'null'}),code('invalid'));
  await assert.rejects(p.read({...first,versionId:'absent'}),code('not_found'));
});
test('S3 rejects unversioned writes and never signs latest', async () => {
  const t = new FakeTransport(); const p = new S3StorageProvider('s3-test', t);
  for (const versionId of ['', 'null', 'bad\nversion']) {
    t.put = async () => ({versionId});
    await assert.rejects(p.put(input()),code('integrity'));
  }
  assert.equal(t.gets.length,0);
});
test('S3 validates metadata, exact version, length and bytes; closes every response', async () => {
  const t = new FakeTransport(); const p = new S3StorageProvider('s3-test', t); const ref = await p.put(input());
  const get = t.get.bind(t);
  const variants = [
    {versionId:'another'}, {contentType:'image/png'}, {contentLength:1}, {sha256:'0'.repeat(64)},
    {body:(async function*(){yield Buffer.from('evil');})()},
    {body:(async function*(){yield Buffer.from('pages');})()},
    {body:(async function*(){yield Buffer.from('p');})()}
  ];
  for (const v of variants) {
    t.get = async item => ({...await get(item),...v});
    await assert.rejects(p.read(ref),code('integrity'));
  }
  assert.equal(t.closed, 1+variants.length);
});
test('S3 failure redacts transport error and does not fall back', async () => {
  const t = new FakeTransport(); const p = new S3StorageProvider('s3-test',t); const ref = await p.put(input());
  t.get = async () => { throw new Error('secret URL'); };
  await assert.rejects(p.read(ref), {message:'STORAGE_UNAVAILABLE'});
  t.signGet = async () => { throw new Error('secret URL'); };
  await assert.rejects(p.signRead(ref),{message:'STORAGE_UNAVAILABLE'});
});
test('registry copies memory to S3 and back preserving integrity and source', async () => {
  const t = new FakeTransport(), s3 = new S3StorageProvider('s3-test',t);
  const mem = new MemoryStorageProvider('memory-test'); const r = new StorageRegistry([mem,s3]);
  const ref = await mem.put(input()); const s3ref = await r.copyVerified(ref,s3.id);
  const copied = await r.copyVerified(s3ref,mem.id);
  for (const v of [ref,s3ref,copied] as ObjectRef[]) assert.equal(Buffer.from(await r.read(v)).toString(),'page');
  assert.equal(ref.sha256,s3ref.sha256);
});
