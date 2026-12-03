import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseScene,pagePercent,readingLink,parseSettings,parseProgress,type Scene,type WholeView,sceneSizes} from './policy';
import {normalizeCover} from '../media/cover-storage';
import sharp from 'sharp';
const url='/media/covers/12345678-1234-4234-8234-123456789abc.webp';
const scenes:Scene[]=[0,10,30,100].map(threshold=>({threshold,desktop:url,mobile:null,wide:null}));
const valid={mode:'WHOLE',totalPages:160,readingMinutes:null,pageUrlTemplate:null,revision:0,scenes};
test('stage thresholds are personal, exact, reversible and fall back only to a reached stage',()=>{
 for(const [pages,threshold] of [[0,0],[15,0],[16,10],[32,10],[48,30],[159,30],[160,100],[16,10]])assert.equal(chooseScene(scenes,pages,160)?.threshold,threshold);
 assert.equal(pagePercent(15,160),9);assert.equal(pagePercent(96,160),60);
 assert.equal(chooseScene(scenes.slice(1),0,160),null);
 assert.equal(chooseScene([...scenes,{threshold:20,desktop:null,mobile:null,wide:null}],32,160)?.threshold,10);
 assert.deepEqual(scenes.map(s=>s.threshold),[0,10,30,100]);
});
test('external source has honest next-page and reread behavior without changing stored progress',()=>{
 const v:WholeView={mode:'WHOLE',totalPages:160,readingMinutes:null,pages:96,revision:4,percent:60,scene:null,pageUrlTemplate:'https://example.invalid/story?page={page}',sourceUrl:'https://example.invalid/book'};
 assert.equal(readingLink(v).href,'https://example.invalid/story?page=97');assert.equal(v.pages,96);
 assert.equal(readingLink({...v,pages:0}).page,1);assert.equal(readingLink({...v,pages:160}).label,'Прочитать заново');
 assert.deepEqual(readingLink({...v,pageUrlTemplate:null}),{href:v.sourceUrl,page:null,label:'Открыть источник'});
 assert.equal(readingLink({...v,pageUrlTemplate:null,sourceUrl:'javascript:alert(1)'}).href,null);
});
test('strict settings and page inputs refuse forged identity, unsafe URLs and invalid numbers',()=>{
 assert.equal(parseSettings(valid).totalPages,160);
 for(const patch of [{totalPages:0},{totalPages:1.5},{totalPages:100001},{mode:'DONOR'},{revision:-1},{pageUrlTemplate:'javascript:{page}'},{pageUrlTemplate:'https://u:p@example.invalid/{page}'},{pageUrlTemplate:'https://example.invalid/{page}/{page}'},{scenes:[{...scenes[0],desktop:'https://example.invalid/a.webp'}]},{scenes:[{...scenes[0],desktop:null,mobile:url}]},{scenes:[scenes[0],scenes[0]]},{userId:1}])assert.throws(()=>parseSettings({...valid,...patch}));
 for(const pages of [-1,0.5,NaN,Infinity,'96',100001])assert.throws(()=>parseProgress({comicId:1,pages,revision:0}));
 assert.throws(()=>parseProgress({comicId:1,pages:96,revision:0,userId:2}));
 assert.equal(parseProgress({comicId:1,pages:96,revision:0}).pages,96);
 // Maximum real payload: eleven scenes and all three variants plus source template.
 assert.ok(Buffer.byteLength(JSON.stringify({...valid,pageUrlTemplate:'https://example.invalid/'+'x'.repeat(650)+'/{page}',scenes:Array.from({length:11},(_,n)=>({threshold:n*10,desktop:url,mobile:url,wide:url}))}))<8192);
});
test('three safe WebP crops have declared dimensions; legacy normalization is unchanged',async()=>{
 const original=await sharp({create:{width:2500,height:1000,channels:3,background:'#78a341'}}).png().toBuffer();
 for(const [width,height] of Object.values(sceneSizes)){
  const image=await normalizeCover(original,{width,height}),meta=await sharp(image).metadata();
  assert.equal(meta.width,width);assert.equal(meta.height,height);assert.equal(meta.format,'webp');assert.equal(meta.exif,undefined);
 }
 const legacy=await sharp(await normalizeCover(original)).metadata();assert.equal(legacy.width,2500);assert.equal(legacy.height,1000);
 await assert.rejects(normalizeCover(Buffer.from('<svg onload="alert(1)"/>'),{width:1600,height:800}));
 await assert.rejects(normalizeCover(Buffer.alloc(6*1024*1024+1)));
});
