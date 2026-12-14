/** Dedicated synthetic PostgreSQL only. No provider requests or production credentials. */
import assert from 'node:assert/strict';
import {randomUUID, randomBytes, createHash} from 'node:crypto';
import {before, after, beforeEach, afterEach, test} from 'node:test';
import {Pool} from 'pg';
const target = process.env.APPEARANCE_TEST_DATABASE_URL;
if (!target) throw Error('Explicit disposable database required');
const url = new URL(target);
if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || url.port !== '55725' || url.username !== 'appearance_qa' || url.pathname !== '/appearance_review' || url.search || url.hash) throw Error('REFUSED database');
process.env.DATABASE_URL = target;
const pool = new Pool({connectionString: target});
let service: typeof import('../src/modules/site-appearance/service');
let actors: {userId:number; sessionId:number}[], book:number;
const image = '/media/covers/12345678-1234-4234-8234-123456789abc.webp';
before(async () => {service = await import('../src/modules/site-appearance/service');});
beforeEach(async () => {
  actors = [];
  for (const role of ['ADMIN', 'EDITOR', 'USER']) {
    const user = (await pool.query("INSERT INTO users(email,role,email_verified_at) VALUES($1,$2,now()) RETURNING id", [randomUUID()+'@example.invalid',role])).rows[0].id;
    const session = (await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour') RETURNING id",[user,createHash('sha256').update(randomBytes(32)).digest('hex')])).rows[0].id;
    actors.push({userId:user,sessionId:session});
  }
  book = (await pool.query("INSERT INTO comics(slug,title) VALUES($1,'Responsive QA') RETURNING id",[randomUUID()])).rows[0].id;
});
afterEach(async () => {
  await pool.query('DELETE FROM site_visuals');
  await pool.query('DELETE FROM administrative_audit_events WHERE actor_user_id=ANY($1::int[])',[actors.map(a=>a.userId)]);
  await pool.query('DELETE FROM comics WHERE id=$1',[book]);
  await pool.query('DELETE FROM users WHERE id=ANY($1::int[])',[actors.map(a=>a.userId)]);
});
after(async () => {await pool.end(); const {db}=await import('../src/db'); await db.$client.end();});
test('independent visuals, retry without duplicate audit, stale edit rejected and explicit reset',async () => {
  const first = {key:'site',desktop:image,mobile:null,revision:0};
  assert.equal((await service.saveVisual(actors[0],first)).revision,1);
  assert.equal((await service.saveVisual(actors[0],first)).revision,1);
  await service.saveVisual(actors[0],{...first,key:'catalog',desktop:null,mobile:image});
  assert.equal((await pool.query('SELECT count(*)::int n FROM site_visuals')).rows[0].n,2);
  assert.equal((await pool.query("SELECT count(*)::int n FROM administrative_audit_events WHERE actor_user_id=$1",[actors[0].userId])).rows[0].n,2);
  await assert.rejects(service.saveVisual(actors[0],{...first,desktop:null}),{status:409});
  await service.saveVisual(actors[0],{key:'site',desktop:null,mobile:null,revision:1});
  assert.equal((await pool.query("SELECT mobile FROM site_visuals WHERE key='catalog'")).rows[0].mobile,image);
});
test('global settings ADMIN only; editor may edit shared work mobile art; expired session denied',async () => {
  for (const actor of actors.slice(1)) await assert.rejects(service.saveVisual(actor,{key:'day',desktop:image,mobile:null,revision:0}),{status:403});
  await assert.rejects(service.saveComicMobile(actors[2],book,{coverMobile:image,bannerMobile:null,revision:0}),{status:403});
  const saved = await service.saveComicMobile(actors[1],book,{coverMobile:image,bannerMobile:null,revision:0});
  assert.equal(saved.coverMobile,image);
  await pool.query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE id=$1",[actors[0].sessionId]);
  await assert.rejects(service.saveVisual(actors[0],{key:'day',desktop:image,mobile:null,revision:0}),{status:401});
});
test('unmanaged URLs rejected; missing and private works cannot gain shared mobile art',async () => {
  await assert.rejects(service.saveVisual(actors[0],{key:'night',desktop:'https://example.invalid/a.webp',mobile:null,revision:0}),{status:400});
  await pool.query("UPDATE comics SET visibility='PRIVATE',owner_user_id=$2 WHERE id=$1",[book,actors[0].userId]);
  await assert.rejects(service.saveComicMobile(actors[0],book,{coverMobile:image,bannerMobile:null,revision:0}),{status:404});
});
