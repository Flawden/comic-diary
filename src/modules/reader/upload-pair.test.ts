import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { StorageError, type StorageProvider, type ObjectRef } from '../storage/contracts';
import { MemoryStorageProvider } from '../storage/memory-provider';
import { StorageRegistry } from '../storage/registry';
import { prepareReaderImage } from './prepare-upload';
import { readerUploadKeys, readerUploadRow, writeReaderUploadPair } from './write-upload-pair';
import { providerPageRef, readerThumbnailRef } from './asset-storage';
const page = '11111111-1111-4111-8111-111111111111', attempt = '22222222-2222-4222-8222-222222222222';
const fixture = () => sharp({create:{width:320,height:640,channels:3,background:'#345678'}}).png().toBuffer();
const budget = 1024 * 1024;

test('original unchanged, thumbnail is bounded WebP, detected MIME and dimensions', async () => {
  const input = await fixture(), p = await prepareReaderImage(input);
  assert.deepEqual(p.original,input); assert.equal(p.mime,'image/png'); assert.equal(p.width,320); assert.equal(p.height,640);
  const meta = await sharp(p.thumbnail).metadata(); assert.equal(meta.format,'webp'); assert.equal(meta.width,80); assert.equal(meta.height,160);
  assert.ok(p.thumbnail.length <= 256 * 1024);
});
test('JPEG and WebP accepted; invalid, truncated, animated, over-pixel and over-byte inputs rejected', async () => {
  const input = await fixture();
  for (const [mime,b] of [['image/jpeg',await sharp(input).jpeg().toBuffer()],['image/webp',await sharp(input).webp().toBuffer()]] as const)
    assert.equal((await prepareReaderImage(b)).mime,mime);
  const huge=await sharp({create:{width:4001,height:3000,channels:3,background:'white'}}).png().toBuffer();
  // Minimal known two-frame 1x1 GIF; GIF is not an allowed source format.
  const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAAAAAAALAAAAAABAAEAAAIBRAAh+QQAAAAAACwAAAAAAQABAAACAUQAOw==','base64');
  for (const b of [Buffer.alloc(0),Buffer.from('not image'),input.subarray(0,40),huge,gif,Buffer.alloc(12*1024*1024+1)])
    await assert.rejects(prepareReaderImage(b),/STORAGE_INVALID/);
});
test('verified pair round trips through existing locator contract',async()=>{
  const registry=new StorageRegistry([new MemoryStorageProvider('media-a')]), input=await fixture();
  const pair=await writeReaderUploadPair(registry,'media-a',page,attempt,input,budget), row=readerUploadRow(pair);
  assert.deepEqual(await registry.read(providerPageRef(row)),input);
  assert.deepEqual(await registry.read(readerThumbnailRef(row)),await registry.read(pair.thumbnail));
  assert.deepEqual(readerUploadKeys(page,attempt),{original:pair.original.key,thumbnail:pair.thumbnail.key});
  assert.throws(()=>readerUploadRow({...pair,thumbnail:{...pair.thumbnail,storageId:'media-b'}}),/STORAGE_INTEGRITY/);
});
test('invalid image, insufficient reservation and invalid attempt ID never write',async()=>{
  let writes=0; const provider:StorageProvider={id:'media-a',async put(){writes++;throw new Error('must not write');},async read(){throw new Error('must not read');}};
  const registry=new StorageRegistry([provider]),input=await fixture();
  await assert.rejects(writeReaderUploadPair(registry,'media-a',page,attempt,Buffer.from('invalid'),budget),/STORAGE_INVALID/);
  await assert.rejects(writeReaderUploadPair(registry,'media-a',page,attempt,input,1),/STORAGE_QUOTA/);
  await assert.rejects(writeReaderUploadPair(registry,'media-a',page,'../bad',input,budget),/STORAGE_INVALID/);
  assert.equal(writes,0);
});
test('partial write and corrupt readback cannot produce READY locators',async()=>{
  const input=await fixture();
  for(const failure of ['second-put','corrupt-read']){
    const memory=new MemoryStorageProvider('media-a');let writes=0;
    const provider:StorageProvider={id:'media-a',async put(v){writes++;if(failure==='second-put'&&writes===2)throw new StorageError('unavailable');return memory.put(v);},async read(ref:ObjectRef){if(failure==='corrupt-read')return Buffer.from('bad');return memory.read(ref);}};
    await assert.rejects(writeReaderUploadPair(new StorageRegistry([provider]),'media-a',page,attempt,input,budget),failure==='second-put'?/STORAGE_UNAVAILABLE/:/STORAGE_INTEGRITY/);
    assert.equal(writes,failure==='second-put'?2:1);
  }
});
