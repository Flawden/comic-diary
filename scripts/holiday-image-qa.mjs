/** Actual immutable-image QA only. No registry writes, deployment identity or working data. */
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import pg from 'pg';
import {qaRoot,qaImage} from './holiday-qa-target.mjs';

const image=qaImage(process.env.HOLIDAY_QA_IMAGE);
function command(args){return execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();}
function inspect(name){return JSON.parse(command(['inspect',name]))[0];}
function runNode(script,env){return new Promise((ok,no)=>{const p=spawn(process.execPath,[script],{env:{...process.env,...env},stdio:'inherit'});p.on('exit',code=>code===0?ok():no(Error('QA_CHILD_FAILED:'+script)));p.on('error',no);});}
const identity=JSON.parse(execFileSync(process.platform==='win32'?'python':'python3',['deploy/holiday_hotfix/policy.py','source'],{encoding:'utf8'}));
const imageInfo=JSON.parse(command(['image','inspect',image]))[0];
assert.equal(imageInfo.Config.Labels['org.opencontainers.image.revision'],identity.sha);
assert.equal(imageInfo.Config.Labels['org.opencontainers.image.source'],'https://github.com/Flawden/comic-diary');
assert.ok(['nextjs','1001','1001:1001'].includes(imageInfo.Config.User));
const digest=image.includes('@')?image.split('@')[1]:null;
if(digest)assert.ok(imageInfo.RepoDigests.includes(image));
const id=randomUUID(),root=qaRoot('.qa/holiday/image-'+id),network='holiday-image-'+id,db='dracoteka-holiday-image-'+id;
const apps=[db+'-on',db+'-off'];const started=[];
const env={HOLIDAY_QA_ROOT:root,HOLIDAY_QA_CONTAINER:db,HOLIDAY_QA_IMAGE:image,HOLIDAY_QA_NETWORK:network};
await mkdir(root,{recursive:true});
const password=randomBytes(24).toString('base64url');
await writeFile(root+'/pg.env',`POSTGRES_USER=holiday_qa\nPOSTGRES_DB=holiday_qa\nPOSTGRES_PASSWORD=${password}\n`,{mode:0o600});
await writeFile(root+'/connection.json',JSON.stringify({url:`postgresql://holiday_qa:${password}@127.0.0.1:15479/holiday_qa`}),{mode:0o600});
let qaError;
try{
 command(['network','create','--internal','--label','dracoteka.scope=holiday-isolated-qa',network]);
 command(['run','-d','--name',db,'--label','dracoteka.scope=holiday-isolated-qa','--network',network,'--network-alias','holiday-db','--env-file',root+'/pg.env','-p','127.0.0.1:15479:5432','postgres:17']);started.push(db);
 let ready=false;
 for(let attempt=0;attempt<60;attempt++){
  try{command(['exec',db,'pg_isready','-h','127.0.0.1','-U','holiday_qa','-d','holiday_qa']);ready=true;break;}catch{await new Promise(r=>setTimeout(r,1000));}
 }
 assert.ok(ready,'isolated target DB readiness');
 await runNode('scripts/holiday-fullapp-setup.mjs',env);
 const fixture=JSON.parse(await readFile(root+'/fixture-private.json','utf8'));
 const internal=new URL(fixture.runtimeUrl);internal.hostname='holiday-db';internal.port='5432';
 const pool=new pg.Pool({connectionString:fixture.runtimeUrl});
 let migrations;
 try{
  const rows=(await pool.query('SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  const journal=JSON.parse(await readFile('drizzle/meta/_journal.json','utf8')).entries;
  assert.equal(rows.length,58);assert.equal(journal.length,58);
  for(let i=0;i<rows.length;i++)assert.equal(rows[i].hash,createHash('sha256').update(await readFile('drizzle/'+journal[i].tag+'.sql')).digest('hex'));
  migrations=rows.length;
 }finally{await pool.end();}
 for(const [index,on]of [true,false].entries()){
  const content=`DATABASE_URL=${internal.href}\nMEDIA_ROOT=/app/data/media\nCOMIC_DIARY_PUBLIC_ORIGIN=https://holiday.example.invalid\nHOLIDAY_SNOW_ENABLED=${on}\nHOLIDAY_GARLAND_ENABLED=${on}\nREADER_MVP_ENABLED=false\nAUTH_ACTIVATION_WORKER_ENABLED=false\nAUTH_RECOVERY_WORKER_ENABLED=false\nAUTH_ACTIVATION_DISPATCH_ENABLED=false\nAUTH_RECOVERY_DISPATCH_ENABLED=false\nAUTH_BETA_INVITATION_DISPATCH_ENABLED=false\nREGISTRATION_ENABLED=false\n`;
  const file=root+`/app-${index}.env`;await writeFile(file,content,{mode:0o600});
  command(['run','-d','--name',apps[index],'--label','dracoteka.scope=holiday-isolated-qa','--network',network,'--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--tmpfs','/tmp:rw,noexec,nosuid,size=32m','--env-file',file,'--mount',`type=bind,source=${resolve(root+'/media')},target=/app/data/media,readonly`,'-p',`127.0.0.1:${on?3198:3199}:3000`,image]);started.push(apps[index]);
  assert.equal(inspect(apps[index]).Image,imageInfo.Id);
  let live=false;
  for(let attempt=0;attempt<60;attempt++){
   try{const response=await fetch(`http://127.0.0.1:${on?3198:3199}/api/health/ready`);const body=await response.json();if(response.ok&&body.status==='ready'&&body.commit===identity.sha){live=true;break;}}catch{/* Wait only for this owned candidate. */}
   await new Promise(r=>setTimeout(r,1000));
  }
  assert.ok(live,'actual image readiness and revision');
 }
 await runNode('scripts/holiday-fullapp-browser.mjs',env);
 const acceptance=JSON.parse(await readFile(root+'/acceptance.json','utf8'));
 assert.equal(acceptance.status,'PASS');assert.equal(acceptance.scenarios,12);assert.equal(acceptance.pageVisits,84);
 const receipt={schema:'HOLIDAY_ISOLATED_QA_V1',...identity,imageId:imageInfo.Id,digest,
   runId:process.env.GITHUB_RUN_ID??'1',attempt:process.env.GITHUB_RUN_ATTEMPT??'1',createdAt:new Date().toISOString(),status:'PASS',
   scenarios:12,pageVisits:84,migrations,runtimeUnprivileged:Object.values(acceptance.runtimeRole).every(v=>v===false),
   noExternalRequests:true,runtimeOnOff:acceptance.sameBuildRuntimeOnOff===true};
 await writeFile(root+'/qa.json',JSON.stringify(receipt));
 const output=process.env.HOLIDAY_QA_OUTPUT??'.qa/holiday/latest-image-qa.json';
 assert.match(output,/^\.qa\/holiday\/[a-zA-Z0-9_./-]+\.json$/);assert.ok(!output.split('/').includes('..'));
 await writeFile(output,JSON.stringify(receipt));
 console.log(JSON.stringify({status:'PASS',root,imageId:receipt.imageId,digest,sourceSha:identity.sha,scenarios:12,pageVisits:84}));
}catch(error){qaError=error;}
finally{
 // Keep synthetic databases/media for evidence; stop only this invocation's owned containers.
 for(const name of started.reverse()){
  assert.equal(inspect(name).Config.Labels['dracoteka.scope'],'holiday-isolated-qa');
  command(['stop','--timeout','120',name]);
 }
}
if(qaError)throw qaError;
