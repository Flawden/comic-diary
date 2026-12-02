import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Pool} from 'pg';
import {drizzle} from 'drizzle-orm/node-postgres';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
const target=new URL(process.env.LIFECYCLE_TEST_DATABASE_URL??'');
const local=target.hostname==='127.0.0.1'&&target.port==='55727'&&target.username==='lifecycle_qa'&&target.pathname==='/lifecycle_review';
const ci=process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='Flawden/comic-diary'&&target.hostname==='127.0.0.1'&&target.port==='5432'&&target.username==='comic_diary_ci'&&target.pathname==='/comic_diary_release';
if(target.protocol!=='postgresql:'||(!local&&!ci))throw Error('Explicit disposable database required');
test('0055 redacts historical deleted-account invitation email once, preserving live bindings, gates and history',async()=>{
 const root=new Pool({connectionString:target.href}),name='redaction_upgrade_'+randomUUID().replaceAll('-',''),folder=mkdtempSync(join(tmpdir(),'redaction-'));
 let pool:Pool|undefined;
 try{
  await root.query('CREATE DATABASE "'+name+'"');const child=new URL(target);child.pathname='/'+name;pool=new Pool({connectionString:child.href});
  const journal=JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8'));
  const base={...journal,entries:journal.entries.filter((e:{idx:number})=>e.idx<=54)};
  mkdirSync(join(folder,'meta'));writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify(base));
  for(const e of base.entries)copyFileSync('drizzle/'+e.tag+'.sql',join(folder,e.tag+'.sql'));
  await migrate(drizzle(pool),{migrationsFolder:folder});
  const admin=(await pool.query("INSERT INTO users(email,role) VALUES('admin@example.invalid','ADMIN') RETURNING id")).rows[0].id;
  const deleted=(await pool.query("INSERT INTO users(email,display_name,is_active,deleted_at) VALUES('deleted-00000000-0000-4000-8000-000000000000@account.invalid','Удалённый пользователь',false,now()) RETURNING id")).rows[0].id;
  const live=(await pool.query("INSERT INTO users(email) VALUES('live@example.invalid') RETURNING id")).rows[0].id;
  for(const [id,email,hash] of [[deleted,'original-deleted@example.invalid','a'],[live,'live@example.invalid','b']])
   await pool.query("INSERT INTO beta_registration_invitations(secret_hash,email,created_by_user_id,pending_user_id,claimed_at,activated_at,expires_at) VALUES(repeat($1,64),$2,$3,$4,now(),now(),now()+interval '7 days')",[hash,email,admin,id]);
  const before=(await pool.query('SELECT * FROM beta_registration_invitations ORDER BY id')).rows;
  const controls=async()=> (await pool!.query('SELECT row_to_json(t) r FROM activation_mail_dispatch_control t UNION ALL SELECT row_to_json(t) FROM password_reset_mail_dispatch_control t')).rows;
  const gates=await controls(),history=(await pool.query('SELECT * FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  await migrate(drizzle(pool),{migrationsFolder:'drizzle'});
  const after=(await pool.query('SELECT * FROM beta_registration_invitations ORDER BY id')).rows;
  assert.equal(after[0].email,`deleted-invitation-${before[0].id}@account.invalid`);assert.ok(after[0].email_redacted_at);
  assert.equal(after[1].email,before[1].email);assert.equal(after[1].email_redacted_at,null);
  for(const key of ['id','secret_hash','pending_user_id','created_by_user_id','expires_at','activated_at'])
   assert.deepEqual(after[0][key],before[0][key]);
  await assert.rejects(pool.query("UPDATE beta_registration_invitations SET email='restored@example.invalid',email_redacted_at=null WHERE id=$1",[before[0].id]),{code:'23514'});
  await assert.rejects(pool.query("UPDATE beta_registration_invitations SET email='deleted-invitation-'||id::text||'@account.invalid',email_redacted_at=now() WHERE id=$1",[before[1].id]),{code:'23514'});
  await migrate(drizzle(pool),{migrationsFolder:'drizzle'});
  assert.deepEqual((await pool.query('SELECT * FROM beta_registration_invitations ORDER BY id')).rows,after);
  assert.deepEqual(await controls(),gates);
  const migrated=(await pool.query('SELECT * FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  assert.equal(migrated.length,journal.entries.length);assert.deepEqual(migrated.slice(0,55),history);
 }finally{if(pool)await pool.end();await root.query('DROP DATABASE IF EXISTS "'+name+'"');await root.end();rmSync(folder,{recursive:true,force:true});}
});
