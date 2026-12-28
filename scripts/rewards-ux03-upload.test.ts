import assert from 'node:assert/strict';
import {test,after,before,mock} from 'node:test';
import sharp from 'sharp';
process.env.DATABASE_URL='postgresql://unused:unused@127.0.0.1:1/unused';
let normalizeReward: typeof import('../src/modules/cosmetics/media').normalizeReward;
before(async()=>{({normalizeReward}=await import('../src/modules/cosmetics/media'));});
after(async()=>{const {pool}=await import('../src/db');await pool.end();});
test('image rejection retains technical code and gives a safe concrete reason',async()=>{
 const bytes=await sharp({create:{width:128,height:64,channels:4,background:{r:1,g:2,b:3,alpha:0.5}}}).png().toBuffer();
 await assert.rejects(()=>normalizeReward(bytes,'FRAME','image/png'),e=>{
  const err=e as Error&{status:number;kind:string;reason?:string};
  assert.equal(err.kind,'invalid_image');assert.equal(err.status,400);assert.equal(err.reason,'not_square');return true;
 });
});

test('all previous image limits remain enforced with diagnostic reasons',async()=>{
 const make=(width:number,height:number,alpha:number)=>sharp({create:{width,height,channels:4,background:{r:1,g:2,b:3,alpha}}}).png().toBuffer();
 const cases:[Buffer,string,string,number][]=[
  [await make(32,32,0.5),'image/png','dimensions',400],
  [await make(2049,64,0.5),'image/png','dimensions',400],
  [await make(64,64,1),'image/png','no_transparency',400],
  [await make(64,64,0),'image/png','fully_transparent',400],
  [await make(64,64,0.5),'image/webp','mime_mismatch',400],
  [await sharp(await make(64,64,0.5)).jpeg().toBuffer(),'image/jpeg','unsupported_format',400],
  [Buffer.from('not an image'),'image/png','unreadable_image',400],
  [Buffer.alloc(0),'image/png','empty_file',413],
  [Buffer.alloc(5242881),'image/png','file_size',413],
 ];
 for(const [bytes,mime,reason,status]of cases)await assert.rejects(()=>normalizeReward(bytes,'FRAME',mime),e=>{
  const err=e as Error&{status:number;kind:string;reason?:string};assert.equal(err.status,status);assert.equal(err.kind,status===413?'image_too_large':'invalid_image');assert.equal(err.reason,reason);return true;
 });
 for(const n of [64,2048]){const r=await normalizeReward(await make(n,n,0.5),'FRAME','image/png');assert.equal(r.width,n);assert.equal((await sharp(r.bytes).metadata()).format,'webp');}
});
test('HTTP adds only the safe reason, keeping existing error and status contracts',async()=>{
 const {envelope}=await import('../src/modules/appearance/http');const {AppearanceError}=await import('../src/modules/appearance/policy');
 const r=await envelope(async()=>{throw new AppearanceError(400,'invalid_image','not_square');});assert.equal(r.status,400);assert.deepEqual(await r.json(),{error:'invalid_image',reason:'not_square'});
 const old=await envelope(async()=>{throw new AppearanceError(403,'forbidden');});assert.equal(old.status,403);assert.deepEqual(await old.json(),{error:'forbidden'});
});
test('safe Russian upload text never echoes unknown technical codes or server details',async()=>{
 const {uploadErrorMessage}=await import('../src/modules/cosmetics/upload-errors');
 assert.match(uploadErrorMessage('invalid_image','not_square'),/квадратным/);
 assert.match(uploadErrorMessage('invalid_image','no_transparency'),/прозрачный фон/);
 assert.match(uploadErrorMessage('body_too_large'),/5 МиБ/);
 const text=uploadErrorMessage('private_internal_path','untrusted server stack');assert.ok(!text.includes('private')&&!text.includes('stack'));
 assert.ok(!uploadErrorMessage('invalid_image').includes('invalid_image'));
});
test('client preserves diagnostic codes while showing safe text for API, network and non-JSON failures',async()=>{
 const {uploadImage,rewardRequest}=await import('../src/modules/cosmetics/client');
 const {RewardRequestError}=await import('../src/modules/cosmetics/upload-errors');
 const file=new File(['fake'],'frame.png',{type:'image/png'});
 const fetch=mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({error:'invalid_image',reason:'not_square'}),{status:400}));
 try{
  await assert.rejects(()=>uploadImage(file,'FRAME'),e=>{assert.ok(e instanceof RewardRequestError);assert.equal(e.code,'invalid_image');assert.equal(e.reason,'not_square');assert.match(e.message,/квадратным/);assert.ok(!e.message.includes('invalid_image'));return true;});
  fetch.mock.mockImplementation(async()=>{throw Error('private network stack');});
  await assert.rejects(()=>uploadImage(file,'FRAME'),e=>{assert.ok(e instanceof RewardRequestError);assert.equal(e.code,'upload_unavailable');assert.ok(!e.message.includes('private'));return true;});
  await assert.rejects(()=>rewardRequest('/unused'),e=>{assert.ok(e instanceof RewardRequestError);assert.equal(e.code,'request_unavailable');assert.ok(!e.message.includes('private'));return true;});
  fetch.mock.mockImplementation(async()=>new Response('<html>private upstream</html>',{status:503}));
  await assert.rejects(()=>uploadImage(file,'FRAME'),e=>{assert.ok(e instanceof RewardRequestError);assert.equal(e.status,503);assert.ok(!e.message.includes('private'));return true;});
  fetch.mock.mockImplementation(async()=>new Response(JSON.stringify({error:'private_unexpected_code'}),{status:503}));
  await assert.rejects(()=>rewardRequest('/unused'),e=>{assert.ok(e instanceof RewardRequestError);assert.equal(e.code,'private_unexpected_code');assert.ok(!e.message.includes(e.code));return true;});
 }finally{fetch.mock.restore();}
});
