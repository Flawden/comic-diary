import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sha256, type SignedReadProvider} from '../storage/contracts';
import {StorageRegistry} from '../storage/registry';
import {MemoryStorageProvider} from '../storage/memory-provider';
import {signReaderPage,readerThumbnailRef,MAX_READER_THUMBNAIL_BYTES} from './asset-storage';
import {stagingReadConfig} from './remote-read-policy';
import {fetchSignedImage} from './signed-image';
import {readerImageEtag} from './image-etag';
const bytes=Buffer.from('fixture'), hash=sha256(bytes), etag='"'+hash+'"';
const row={storage_id:'media-a',asset_key:'reader-objects/work/page.webp',version_id:'opaque+/=',sha256:hash,bytes:bytes.length,mime:'image/webp'};
const url='https://s3.example.invalid/bucket/page?signature=synthetic';
function signer(expiresInSeconds=120, href=url) {
  let calls=0;
  const provider: SignedReadProvider={id:'media-a', async put(){throw Error('must not write');},async read(){throw Error('must not proxy');},async signRead(ref){calls++;assert.equal(ref.versionId,row.version_id);assert.equal(ref.key,row.asset_key);return {url:href,expiresInSeconds};}};
  return {registry:new StorageRegistry([provider]),calls:()=>calls};
}
const env: NodeJS.ProcessEnv={READER_MVP_ENABLED:'true',READER_STORAGE:'s3-staging-read',NODE_ENV:'production',COMIC_DIARY_DEPLOYMENT_ENV:'staging',DATABASE_URL:'postgresql://comic_stage:dummy@db:5432/comic_diary_stage',READER_S3_STORAGE_ID:'media-a'};
test('remote read admission is staging-only and default off',()=>{
  assert.equal(stagingReadConfig(env).id,'media-a');
  for(const change of [{READER_MVP_ENABLED:'false'},{READER_STORAGE:'disabled'},{COMIC_DIARY_DEPLOYMENT_ENV:'production'},{DATABASE_URL:'postgresql://comic_stage:dummy@db:5432/comic_diary'},{DATABASE_URL:undefined},{READER_S3_STORAGE_ID:'reader-local-test-db'}])assert.throws(()=>stagingReadConfig({...env,...change}),/STORAGE_INVALID/);
});
test('version-pinned grant does not read or proxy bytes',async()=>{
  const s=signer();assert.deepEqual(await signReaderPage(s.registry,row),{kind:'signed-image-v1',url,expiresInSeconds:120,sha256:hash,bytes:bytes.length,contentType:'image/webp'});assert.equal(s.calls(),1);
  await assert.rejects(signReaderPage(s.registry,{...row,storage_id:'unknown'}),/STORAGE_UNKNOWN_STORAGE/);
  await assert.rejects(signReaderPage(new StorageRegistry([new MemoryStorageProvider('media-a')]),row),/STORAGE_UNAVAILABLE/);
  assert.equal(s.calls(),1);
});
test('unsafe grants and excessive TTL fail closed',async()=>{
  for(const [ttl,href] of [[121,url],[0,url],[120,'http://s3.example.invalid'],[120,'https://u:p@s3.example.invalid']] as const)await assert.rejects(signReaderPage(signer(ttl,href).registry,row),/STORAGE_INTEGRITY/);
});
test('browser downloads verified bytes without credentials, redirects or referrer',async()=>{
  const grant=await signReaderPage(signer().registry,row);
  const response=await fetchSignedImage(grant,etag,new AbortController().signal,async(input,init)=>{
    assert.equal(input,url);assert.equal(init?.credentials,'omit');assert.equal(init?.redirect,'error');assert.equal(init?.referrerPolicy,'no-referrer');assert.equal(init?.cache,'no-store');
    return new Response(bytes,{headers:{'content-type':'image/webp'}});
  });
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
});
test('grant mismatch, wrong type, excess and corrupt bytes never return an image',async()=>{
  const grant=await signReaderPage(signer().registry,row), signal=new AbortController().signal;
  await assert.rejects(fetchSignedImage(grant,'"other"',signal,async()=>{throw Error('must not fetch');}),/image_grant/);
  for(const [body,type,error] of [[bytes,'text/html',/image_response/],[Buffer.from('longer fixture'),'image/webp',/image_size/],[Buffer.from('bad'),'image/webp',/image_size/],[Buffer.from('corrupt'),'image/webp',/image_integrity/]] as const){
    await assert.rejects(fetchSignedImage(grant,etag,signal,async()=>new Response(body,{headers:{'content-type':type}})),error);
  }
});

const thumbBytes=Buffer.from('thumb'), thumbHash=sha256(thumbBytes);
const thumbRow={...row,thumbnail_key:'reader-thumbnails/work/page.webp',thumbnail_version_id:'thumb+/=',thumbnail_sha256:thumbHash,thumbnail_bytes:thumbBytes.length};
test('thumbnail is a separate immutable object, with its own ETag and no page GET',async()=>{
  const calls:string[]=[];
  const p:SignedReadProvider={id:'media-a',async put(){throw Error('must not write');},async read(){throw Error('must not proxy');},async signRead(ref){calls.push(ref.key);assert.equal(ref.versionId,thumbRow.thumbnail_version_id);assert.equal(ref.sha256,thumbHash);return {url,expiresInSeconds:120};}};
  const grant=await signReaderPage(new StorageRegistry([p]),thumbRow,true);
  assert.deepEqual(calls,[thumbRow.thumbnail_key]);assert.equal(grant.sha256,thumbHash);assert.equal(grant.bytes,thumbBytes.length);
  const tag=readerImageEtag(thumbHash,true,true);assert.equal(tag,'"'+thumbHash+'"');
  const b=await fetchSignedImage(grant,tag,new AbortController().signal,async()=>new Response(thumbBytes,{headers:{'content-type':'image/webp'}}));assert.deepEqual(Buffer.from(await b.arrayBuffer()),thumbBytes);
  assert.equal(readerImageEtag(hash,true,false),'"'+hash+'-thumb-v1"');assert.equal(readerImageEtag(hash,false,false),etag);
  await assert.rejects(fetchSignedImage(grant,readerImageEtag(hash,true,true),new AbortController().signal,async()=>{throw Error('must not fetch');}),/image_grant/);
});
test('missing, partial, oversized or wrong-namespace thumbnail is never a full-page fallback',async()=>{
  const s=signer();
  for(const candidate of [row,{...thumbRow,thumbnail_key:row.asset_key},{...thumbRow,thumbnail_version_id:'null'},{...thumbRow,thumbnail_sha256:'bad'},{...thumbRow,thumbnail_bytes:MAX_READER_THUMBNAIL_BYTES+1},{...thumbRow,thumbnail_bytes:0},{...thumbRow,storage_id:null}]) {
    assert.throws(()=>readerThumbnailRef(candidate),/STORAGE_INVALID/);
    await assert.rejects(signReaderPage(s.registry,candidate,true),/STORAGE_INVALID/);
  }
  assert.equal(s.calls(),0);
});
