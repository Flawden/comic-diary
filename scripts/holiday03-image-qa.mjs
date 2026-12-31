/** LOCAL ONLY actual-image experiment. Cannot satisfy any release gate. Private synthetic DB, no host ports or registry writes. */
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {qaRoot,qaImage,qaControllerUser} from './holiday-qa-target.mjs';

const image=qaImage(process.env.HOLIDAY_QA_IMAGE);
const controller=qaImage(process.env.HOLIDAY_QA_CONTROLLER);
assert.match(controller,/^sha256:[a-f0-9]{64}$/);
function command(args){
 try{return execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:600000}).trim();}
 catch(error){
  const codes=[...new Set(String(error.stderr??'').match(/\b(?:EACCES|ENOENT|EPERM|ECONNREFUSED|ETIMEDOUT)\b/g)??[])];
  console.error(JSON.stringify({code:'ISOLATED_DOCKER_COMMAND_FAILED',operation:args[0],status:error.status??null,diagnosticCodes:codes}));
  throw Error('ISOLATED_DOCKER_COMMAND_FAILED:'+args[0]);
 }
}
function inspect(name){return JSON.parse(command(['inspect',name]))[0];}
// Local-only proof. No source admission, publication or deployment authority.
assert.equal(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim(),'','clean archived candidate required');
const identity={sha:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),tree:execFileSync('git',['rev-parse','HEAD^{tree}'],{encoding:'utf8'}).trim()};
const imageInfo=JSON.parse(command(['image','inspect',image]))[0];
const controllerInfo=JSON.parse(command(['image','inspect',controller]))[0];
assert.equal(imageInfo.Config.Labels['org.opencontainers.image.revision'],identity.sha);
assert.equal(imageInfo.Config.Labels['org.opencontainers.image.source'],'https://github.com/Flawden/comic-diary');
assert.equal(controllerInfo.Config.Labels['org.dracoteka.holiday-qa.sha'],identity.sha);
assert.ok(['nextjs','1001','1001:1001'].includes(imageInfo.Config.User));
const digest=image.includes('@')?image.split('@')[1]:null;
if(digest)assert.ok(imageInfo.RepoDigests.includes(image));
const id=randomUUID(),root=qaRoot('.qa/holiday/image-'+id),db='dracoteka-holiday-image-'+id;
const apps=[db+'-on',db+'-off'];const started=[];
await mkdir(root,{recursive:true});
const password=randomBytes(24).toString('base64url');
const ownerUrl=`postgresql://holiday_qa:${password}@127.0.0.1:15479/holiday_qa`;
await writeFile(root+'/pg.env',`POSTGRES_USER=holiday_qa\nPOSTGRES_DB=holiday_qa\nPOSTGRES_PASSWORD=${password}\n`,{mode:0o600});
await writeFile(root+'/connection.json',JSON.stringify({url:ownerUrl}),{mode:0o600});
await writeFile(root+'/migration.env','DATABASE_URL='+ownerUrl+'\n',{mode:0o600});
function control(args){
 return command(['run','--rm','--label','dracoteka.scope=holiday-isolated-qa','--network','container:'+db,
   '--user',qaControllerUser(process.getuid?.(),process.getgid?.()),
   '--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--shm-size','256m','--tmpfs','/tmp:rw,noexec,nosuid,size=512m',
   '--mount',`type=bind,source=${resolve(root)},target=/qa/${root}`,
   '--env','HOLIDAY_QA_ROOT='+root,'--env','HOLIDAY_QA_CONTAINER='+db,'--env','HOLIDAY_QA_CONTROLLER_MODE=true',
   '--env','HOME=/tmp/qa-home','--env','XDG_CACHE_HOME=/tmp/cache','--env','XDG_CONFIG_HOME=/tmp/config',controller,...args]);
}
let qaError;
try{
 command(['run','-d','--name',db,'--label','dracoteka.scope=holiday-isolated-qa','--network','none','--env-file',root+'/pg.env','postgres:17','postgres','-p','15479']);started.push(db);
 await writeFile(root+'/owned-container.json',JSON.stringify({Config:{Labels:inspect(db).Config.Labels}}));
 let ready=false;
 for(let attempt=0;attempt<60;attempt++){
  try{command(['exec',db,'pg_isready','-h','127.0.0.1','-p','15479','-U','holiday_qa','-d','holiday_qa']);ready=true;break;}catch{await new Promise(r=>setTimeout(r,1000));}
 }
 assert.ok(ready,'final PostgreSQL TCP listener, not initial Unix-socket startup');
 control(['node','-e',`const fs=require('fs');const {Client}=require('pg');(async()=>{const f=JSON.parse(fs.readFileSync('${root}/connection.json'));const c=new Client({connectionString:f.url,connectionTimeoutMillis:3000});await c.connect();try{const r=(await c.query("SELECT current_database() name,current_setting('server_version_num')::int/10000 version")).rows[0];if(r.name!=='holiday_qa'||r.version!==17)throw Error('wrong target');}finally{await c.end();}})().catch(()=>process.exit(1));`]);
 command(['run','--rm','--network','container:'+db,'--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--env-file',root+'/migration.env',image,'node','scripts/migrate-production.mjs']);
 control(['node','scripts/holiday02-setup.mjs']);
 const fixture=JSON.parse(await readFile(root+'/fixture-private.json','utf8'));
 for(const [index,on]of [true,false].entries()){
  const content=`DATABASE_URL=${fixture.runtimeUrl}\nPORT=${on?3198:3199}\nMEDIA_ROOT=/app/data/media\nCOMIC_DIARY_PUBLIC_ORIGIN=https://holiday.example.invalid\nHOLIDAY_SNOW_ENABLED=${on}\nHOLIDAY_GARLAND_ENABLED=${on}\nREADER_MVP_ENABLED=false\nAUTH_ACTIVATION_WORKER_ENABLED=false\nAUTH_RECOVERY_WORKER_ENABLED=false\nAUTH_ACTIVATION_DISPATCH_ENABLED=false\nAUTH_RECOVERY_DISPATCH_ENABLED=false\nAUTH_BETA_INVITATION_DISPATCH_ENABLED=false\nREGISTRATION_ENABLED=false\n`;
  const file=root+`/app-${index}.env`;await writeFile(file,content,{mode:0o600});
  command(['run','-d','--name',apps[index],'--label','dracoteka.scope=holiday-isolated-qa','--network','container:'+db,
    '--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--tmpfs','/tmp:rw,noexec,nosuid,size=32m','--env-file',file,
    '--mount',`type=bind,source=${resolve(root+'/media')},target=/app/data/media,readonly`,image]);started.push(apps[index]);
  assert.equal(inspect(apps[index]).Image,imageInfo.Id);
  control(['node','-e',`(async()=>{for(let n=0;n<60;n++){try{const r=await fetch('http://127.0.0.1:${on?3198:3199}/api/health/ready');const b=await r.json();if(r.ok&&b.status==='ready'&&b.commit==='${identity.sha}')return;}catch{}await new Promise(r=>setTimeout(r,1000));}process.exit(1);})()`]);
 }
 control(['node','scripts/holiday03-fullapp-browser.mjs']);
 control(['node','scripts/holiday02-performance.mjs']);
 const performance=JSON.parse(await readFile(root+'/paired-performance.json','utf8'));
 assert.equal(performance.results.length,12);assert.equal(performance.samplesPerStatePerScenario,240);
 await writeFile(root+'/paired-performance.json',JSON.stringify({...performance,sourceSha:identity.sha,imageId:imageInfo.Id}));
 const acceptance=JSON.parse(await readFile(root+'/acceptance.json','utf8'));
 assert.equal(acceptance.status,'PASS');assert.equal(acceptance.scenarios,12);assert.ok(acceptance.pageVisits>=84);
 const receipt={schema:'HOLIDAY03_LOCAL_ONLY_QA_V1',productionDeploymentAuthorized:false,publicationAuthorized:false,...identity,imageId:imageInfo.Id,digest,
   runId:process.env.GITHUB_RUN_ID??'1',attempt:process.env.GITHUB_RUN_ATTEMPT??'1',createdAt:new Date().toISOString(),status:'PASS',
   performanceScenarios:performance.results.length,frameSamplesPerState:performance.samplesPerStatePerScenario,scenarios:12,pageVisits:acceptance.pageVisits,migrations:58,runtimeUnprivileged:Object.values(acceptance.runtimeRole).every(v=>v===false),
   noExternalRequests:true,runtimeOnOff:acceptance.sameBuildRuntimeOnOff===true};
 await writeFile(root+'/qa.json',JSON.stringify(receipt));
 const output=process.env.HOLIDAY_QA_OUTPUT??'.qa/holiday/latest-holiday03-local-qa.json';
 assert.match(output,/^\.qa\/holiday\/[a-zA-Z0-9_./-]+\.json$/);assert.ok(!output.split('/').includes('..'));
 await writeFile(output,JSON.stringify(receipt));
 console.log(JSON.stringify({status:'PASS',root,imageId:receipt.imageId,controllerImageId:controllerInfo.Id,digest,sourceSha:identity.sha,scenarios:12,pageVisits:acceptance.pageVisits}));
}catch(error){qaError=error;}
finally{
 // Preserve synthetic databases/media; stop only this invocation's owned containers.
 for(const name of started.reverse()){
  assert.equal(inspect(name).Config.Labels['dracoteka.scope'],'holiday-isolated-qa');
  command(['stop','--timeout','120',name]);
 }
}
if(qaError)throw qaError;
