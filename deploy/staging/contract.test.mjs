import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
test('Windows operator archives preserve reviewed LF bytes for host receipts',()=>{
 const archive=execFileSync('git',['-c','core.autocrlf=true','archive','--format=tar','HEAD','deploy/staging/seed.cjs']);
 const source=execFileSync('git',['show','HEAD:deploy/staging/seed.cjs']);
 assert.ok(source.includes(Buffer.from('\n')));
 assert.ok(archive.includes(source),'Git archive must export the same bytes as the reviewed blob, even with Windows autocrlf');
});
test('stage has private ingress, separate bounded data/services and no provider credentials',()=>{
 const config=JSON.parse(execFileSync('docker',['compose','-f','deploy/staging/compose.yml','config','--format','json'],{encoding:'utf8',env:{...process.env,STAGE_IMAGE:'ghcr.io/flawden/comic-diary@sha256:'+'a'.repeat(64),STAGE_DB_PASSWORD:'synthetic-contract-only'}}));
 assert.equal(config.name,'comic-diary-stage');
 assert.deepEqual(Object.keys(config.services).sort(),['app','db','media-init','proxy']);
 assert.ok(config.networks.stage_backend.internal);
 assert.equal(config.services.app.environment.COMIC_DIARY_DEPLOYMENT_ENV,'staging');
 assert.equal(config.services.app.environment.COMIC_DIARY_PUBLIC_ORIGIN,'https://127.0.0.1:18084');
 assert.match(config.services.app.environment.DATABASE_URL,/@db:5432\/comic_diary_stage$/);
 assert.equal(config.services.db.environment.POSTGRES_DB,'comic_diary_stage');
 assert.ok(config.services.db.healthcheck.test[1].includes('psql -h 127.0.0.1'));
 for(const service of Object.values(config.services)) {assert.ok(service.mem_limit<=320*1024*1024);assert.ok(Number(service.cpus)<=.25);assert.ok(!service.privileged);assert.ok(!service.volumes?.some(v=>v.source.includes('comic_diary_pgdata')||v.target.includes('docker.sock')));}
 assert.equal(config.services.app.ports,undefined);assert.equal(config.services.db.ports,undefined);
 assert.equal(config.services.proxy.ports[0].host_ip,'127.0.0.1');assert.equal(config.services.proxy.ports[0].published,'18084');
 assert.equal(config.services.proxy.ports.length,2);
 assert.equal(config.services.proxy.ports[1].host_ip,'127.0.0.1');assert.equal(config.services.proxy.ports[1].published,'18085');
 const env=config.services.app.environment;
 const flags=Object.keys(env).filter(k=>/^(AUTH_|PASSWORD_RESET_|REGISTRATION_)/.test(k));assert.equal(flags.length,18);for(const flag of flags)assert.equal(env[flag],'false');
 assert.equal(env.RESEND_API_KEY,undefined);assert.equal(env.AUTH_ACTIVATION_OUTBOX_KEY_BASE64,undefined);
});
test('stage alone publishes and deploys within one workflow',()=>{
 const ci=readFileSync('.github/workflows/ci.yml','utf8').replace(/\r\n/g,'\n');
 const publish=ci.slice(ci.indexOf('\n  publish:\n'),ci.indexOf('\n  deploy-staging:\n'));
 const stage=ci.slice(ci.indexOf('\n  deploy-staging:\n'),ci.indexOf('\n  deploy:\n'));
 const prod=ci.slice(ci.indexOf('\n  deploy:\n'));
 for(const job of [publish,stage])assert.ok(job.includes("if: github.event_name == 'push' && github.ref == 'refs/heads/staging'"));
 assert.ok(publish.includes('IMAGE_REPOSITORY: ghcr.io/flawden/comic-diary-stage'));
 assert.ok(publish.includes('docker pull "$sha_ref"'));
 assert.ok(publish.includes('expected_id="$(docker image inspect comic-diary:release'));
 assert.ok(!publish.includes('.RepoDigests'));
 for(const check of ['verify','database','windows-backup-client'])assert.ok(publish.includes('      - '+check));
 assert.ok(stage.includes('needs: [classify, publish]'));
 assert.ok(stage.includes('STAGE_IMAGE_ID: ${{ needs.publish.outputs.digest }}'));
 assert.ok(stage.includes('--deployment'));
 assert.ok(stage.includes('environment: staging'));
 assert.ok(!stage.includes('secrets.DEPLOY_SSH_PRIVATE_KEY'));
 assert.ok(prod.includes("github.ref == 'refs/heads/master' && false"));
 assert.ok(!prod.includes('STAGING_DEPLOY_'));
 assert.throws(()=>readFileSync('.github/workflows/staging-migration-preflight.yml'),{code:'ENOENT'});
});
test('fresh stage database is SQL-ready over TCP when declared healthy', {timeout:180000},()=>{
 const project='comic-stage-cold-'+process.pid;
 const env={...process.env,STAGE_IMAGE:'unused-contract-image',STAGE_DB_PASSWORD:'synthetic-cold-start-only'};
 const prefix=['compose','--project-name',project,'-f','deploy/staging/compose.yml'];
 const run=args=>execFileSync('docker',[...prefix,...args],{encoding:'utf8',env,timeout:150000,stdio:['ignore','pipe','pipe']});
 try{
  run(['up','-d','--wait','db']);const container=run(['ps','-q','db']).trim();assert.match(container,/^[a-f0-9]{64}$/);
  const result=execFileSync('docker',['exec','-e','PGPASSWORD=synthetic-cold-start-only',container,'psql','-h','127.0.0.1','-U','comic_stage','-d','comic_diary_stage','-Atqc',"SELECT current_database()"],{encoding:'utf8',timeout:10000});
  assert.equal(result.trim(),'comic_diary_stage');
 }finally{run(['down','-v']);}
});
