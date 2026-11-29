import assert from "node:assert/strict";
import test from "node:test";
import {randomUUID} from "node:crypto";
import {performance} from "node:perf_hooks";
import {Pool} from "pg";
import {drizzle} from "drizzle-orm/node-postgres";
import {migrate} from "drizzle-orm/node-postgres/migrator";
const target=new URL(process.env.LIFECYCLE_TEST_DATABASE_URL??"");
const local=target.hostname==='127.0.0.1'&&target.port==='55727'&&target.username==='lifecycle_qa'&&target.pathname==='/lifecycle_review';
const ci=process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='Flawden/comic-diary'&&target.hostname==='127.0.0.1'&&target.port==='5432'&&target.username==='comic_diary_ci'&&target.pathname==='/comic_diary_release';
if(target.protocol!=='postgresql:'||(!local&&!ci))throw Error('Explicit disposable target required');
test('login missing/disabled/pending accounts stay generic and missing lookups retain Argon2 work',async()=>{
 const root=new Pool({connectionString:target.href}),name='login_cost_'+randomUUID().replaceAll('-','');
 await root.query('CREATE DATABASE "'+name+'"');const child=new URL(target);child.pathname='/'+name;process.env.DATABASE_URL=child.href;
 const pool=new Pool({connectionString:child.href});
 const {db}=await import('../src/db');
 try{
  await migrate(drizzle(pool),{migrationsFolder:'drizzle'});
  const {hashPassword}=await import('../src/modules/auth/password');
  const {authenticatePasswordLogin:login}=await import('../src/modules/auth/login-service');
  const email=randomUUID()+'@example.invalid',missing=randomUUID()+'@example.invalid',password='Synthetic-login-password-123!';
  await pool.query('INSERT INTO users(email,password_hash,email_verified_at) VALUES($1,$2,now())',[email,await hashPassword(password)]);
  assert.ok(await login(email,password));assert.equal(await login(missing,'dummy-login-never-an-account'),null);
  const samples={known:[] as number[],missing:[] as number[]};
  for(let i=0;i<20;i++)for(const key of i%2?['missing','known'] as const:['known','missing'] as const){
   const start=performance.now();assert.equal(await login(key==='known'?email:missing,'Incorrect synthetic password'),null);samples[key].push(performance.now()-start);
  }
  const median=(v:number[])=>v.sort((a,b)=>a-b)[Math.floor(v.length/2)];
  const knownMs=median(samples.known),missingMs=median(samples.missing);
  // Broad regression bound, not a constant-time guarantee or production benchmark.
  // The former fast DB-only path was ~1.6ms vs ~23ms for Argon2.
  assert.ok(missingMs>=knownMs*.25,`Missing lookup skipped comparable hash work (${missingMs}/${knownMs}ms)`);
  await pool.query('UPDATE users SET is_active=false WHERE email=$1',[email]);assert.equal(await login(email,password),null);
  await pool.query('UPDATE users SET is_active=true,email_verified_at=null,verification_required_at=now() WHERE email=$1',[email]);assert.equal(await login(email,password),null);
  console.log('LOGIN_COST_MEDIANS='+JSON.stringify({knownMs,missingMs}));
 }finally{await pool.end();await db.$client.end();await root.query('DROP DATABASE "'+name+'"');await root.end();}
});
