import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {test,after} from 'node:test';
const dir=mkdtempSync(join(tmpdir(),'stage-rewards-flags-'));
const file=join(dir,'synthetic.env');
const env={STAGE_IMAGE:'example.invalid/stage:config-only',STAGE_DB_PASSWORD:'synthetic-only',COMIC_DIARY_IMAGE:'example.invalid/production:config-only',POSTGRES_DB:'synthetic',POSTGRES_USER:'synthetic',POSTGRES_PASSWORD:'synthetic-only',COMIC_DIARY_PUBLIC_ORIGIN:'https://reader.example.invalid',DOCKER_CONFIG:dir};
for(const name of ['PATH','Path','SystemRoot','WINDIR','PATHEXT','TEMP','TMP','ProgramFiles'])if(process.env[name]!==undefined)env[name]=process.env[name];
function render(kind,values={},contents=''){
 writeFileSync(file,contents);
 return JSON.parse(execFileSync('docker',['compose','--env-file',file,'-f',resolve(kind==='staging'?'deploy/staging-migration/compose.yml':'deploy/compose.production.yml'),'config','--format','json'],{encoding:'utf8',timeout:30000,env:{...env,...values}}));
}
after(()=>rmSync(dir,{recursive:true}));
test('staging personal and achievements default OFF, including explicitly empty interpolation',()=>{
 for(const values of [{},{STAGE_PERSONAL_SPACE_ENABLED:'',STAGE_ACHIEVEMENTS_ENABLED:''}]){
  const c=render('staging',values);
  assert.equal(c.services.app.environment.PERSONAL_SPACE_ENABLED,'false');
  assert.equal(c.services.app.environment.ACHIEVEMENTS_ENABLED,'false');
 }
});
test('only explicit stage configuration enables each gate independently',()=>{
 for(const [personal,achievements] of [['true','true'],['true','false'],['false','true']]){
  const c=render('staging',{STAGE_PERSONAL_SPACE_ENABLED:personal,STAGE_ACHIEVEMENTS_ENABLED:achievements});
  assert.equal(c.services.app.environment.PERSONAL_SPACE_ENABLED,personal);
  assert.equal(c.services.app.environment.ACHIEVEMENTS_ENABLED,achievements);
  assert.equal(c.services.app.environment.READER_MVP_ENABLED,'false');
  assert.equal(c.services.app.environment.READER_STORAGE,'disabled');
  for(const name of ['REGISTRATION_ENABLED','AUTH_RECOVERY_WORKER_ENABLED','AUTH_ACTIVATION_WORKER_ENABLED'])assert.equal(c.services.app.environment[name],'false');
 }
});
test('selected env-file reaches staging and cannot be replaced by unscoped host gates',()=>{
 const c=render('staging',{PERSONAL_SPACE_ENABLED:'false',ACHIEVEMENTS_ENABLED:'false'},'STAGE_PERSONAL_SPACE_ENABLED=true\nSTAGE_ACHIEVEMENTS_ENABLED=true\n');
 assert.equal(c.services.app.environment.PERSONAL_SPACE_ENABLED,'true');
 assert.equal(c.services.app.environment.ACHIEVEMENTS_ENABLED,'true');
});
test('production rendering is identical with staging flags absent or true',()=>{
 assert.deepEqual(render('production'),render('production',{STAGE_PERSONAL_SPACE_ENABLED:'true',STAGE_ACHIEVEMENTS_ENABLED:'true'}));
});
