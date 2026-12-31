import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const read=p=>readFileSync(p,'utf8').replace(/\r\n/g,'\n');

test('shared holiday engine exactly matches the accepted production snapshot',()=>{
 const m=JSON.parse(read('docs/holiday-stage-sync/SOURCE-PARITY.json'));
 assert.equal(m.productionSha,'9a947d7b5885edcd48ef2e5c4dde922ea3c49458');
 for(const [path,expected] of Object.entries(m.files))assert.equal(createHash('sha256').update(read(path)).digest('hex'),expected,path);
});
test('staging passes independent holiday switches with fail-closed defaults',()=>{
 const base={...process.env,STAGE_IMAGE:'ghcr.io/flawden/comic-diary-stage@sha256:'+'a'.repeat(64),STAGE_DB_PASSWORD:'isolated-contract-only'};
 delete base.STAGE_HOLIDAY_SNOW_ENABLED;delete base.STAGE_HOLIDAY_GARLAND_ENABLED;
 const render=(path,env)=>JSON.parse(execFileSync('docker',['compose','-f',path,'config','--format','json'],{encoding:'utf8',env}));
 for(const path of ['deploy/staging/compose.yml','deploy/staging-migration/compose.yml'])for(const [snow,garland] of [[undefined,undefined],['true',undefined],[undefined,'true'],['true','true']]){
  const env={...base};if(snow)env.STAGE_HOLIDAY_SNOW_ENABLED=snow;if(garland)env.STAGE_HOLIDAY_GARLAND_ENABLED=garland;
  const c=render(path,env);assert.equal(c.services.app.environment.HOLIDAY_SNOW_ENABLED,snow??'false');assert.equal(c.services.app.environment.HOLIDAY_GARLAND_ENABLED,garland??'false');
  assert.equal(c.services.app.environment.READER_MVP_ENABLED,'false');
 }
});
