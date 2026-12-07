import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isStagingFixture,stagingFixture,FIXTURE_KEY} from './staging-fixture';
test('fixture storage is never admitted on production, localhost, foreign DB or default config',()=>{
 const before={...process.env};try{process.env.READER_STORAGE='disabled';assert.equal(isStagingFixture(),false);
 for(const [env,url] of [['production','postgresql://comic_stage:x@db:5432/comic_diary_stage'],['staging','postgresql://prod:x@db:5432/comic_diary'],['staging','postgresql://comic_stage:x@127.0.0.1:5432/comic_diary_stage']]){Object.assign(process.env,{NODE_ENV:'production'});process.env.READER_STORAGE='staging-fixture';process.env.COMIC_DIARY_DEPLOYMENT_ENV=env;process.env.DATABASE_URL=url;assert.throws(()=>isStagingFixture());}
 }finally{process.env=before;}
});
test('fixture resolves one fixed public asset, verifies bytes and refuses user paths',async()=>{
 const before={...process.env};try{Object.assign(process.env,{NODE_ENV:'production',READER_STORAGE:'staging-fixture',COMIC_DIARY_DEPLOYMENT_ENV:'staging',DATABASE_URL:'postgresql://comic_stage:disposable@db:5432/comic_diary_stage'});
 assert.equal(isStagingFixture(),true);const original=await readFile('public/images/fantasy-editorial/catalog/catalog-fireplace-dragon.webp'),sha=createHash('sha256').update(original).digest('hex');assert.ok(original.length<1024*1024);assert.deepEqual(await stagingFixture(FIXTURE_KEY,sha),original);await assert.rejects(stagingFixture('../../.env',sha));await assert.rejects(stagingFixture(FIXTURE_KEY,'0'.repeat(64)));
 }finally{process.env=before;}
});
