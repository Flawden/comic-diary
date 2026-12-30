import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {qaRoot,qaContainer,qaImage} from './holiday-qa-target.mjs';

test('disposable image QA refuses working paths, containers, tags and other registries',()=>{
 const id='12345678-1234-1234-1234-123456789abc';
 assert.equal(qaRoot('.qa/holiday/image-'+id),'.qa/holiday/image-'+id);
 assert.equal(qaContainer('dracoteka-holiday-image-'+id),'dracoteka-holiday-image-'+id);
 assert.equal(qaImage('sha256:'+'a'.repeat(64)),'sha256:'+'a'.repeat(64));
 assert.equal(qaImage('ghcr.io/flawden/comic-diary@sha256:'+'a'.repeat(64)),'ghcr.io/flawden/comic-diary@sha256:'+'a'.repeat(64));
 for(const path of ['/opt/dracoteka-production','../working','.qa/holiday/../prod','C:/private',null])assert.throws(()=>qaRoot(path));
 for(const name of ['dracoteka-production-db-1','dracoteka-staging-db-1','postgres',null])assert.throws(()=>qaContainer(name));
 for(const image of ['latest','ghcr.io/flawden/comic-diary:master','ghcr.io/other/image@sha256:'+'a'.repeat(64),'sha256:bad',null])assert.throws(()=>qaImage(image));
});

test('actual-image acceptance has no source rebuild or production deployment capability',()=>{
 const script=readFileSync('scripts/holiday-image-qa.mjs','utf8');
 for(const required of ['container:','--read-only','--cap-drop=ALL','HOLIDAY_QA_IMAGE','HOLIDAY_ISOLATED_QA_V1','runtimeOnOff','runtimeUnprivileged','noExternalRequests'])assert.ok(script.includes(required),required);
 assert.ok(script.includes("'none'"), 'database namespace must have no external network');
 assert.ok(script.includes('HOLIDAY_QA_CONTROLLER'), 'real SQL/browser checks run inside the private namespace');
 assert.ok(!script.includes('127.0.0.1:15479:5432'), 'never depend on host published database ports');
 for(const forbidden of ['docker push','ssh ',"'build'",'docker compose'])assert.equal(script.includes(forbidden),false,forbidden);
});
