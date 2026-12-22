/** Audit-only synthetic historical upgrade. Never accepts a working database. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Pool} from 'pg';
import {drizzle} from 'drizzle-orm/node-postgres';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
const target=new URL(process.env.PRESENTATION_TEST_DATABASE_URL??'');
if(target.protocol!=='postgresql:'||target.hostname!=='127.0.0.1'||target.port!=='55576'||target.username!=='comic_diary_ci'||target.pathname!=='/comic_diary_release'||target.search||target.hash)throw Error('Explicit disposable audit target required');
test('0057 to current: synthetic accounts, frame grants, reads, scores, reviews, sources and settings survive replay and old-client writes',async()=>{
 const root=new Pool({connectionString:target.href}),name='customer_upgrade_'+randomUUID().replaceAll('-',''),folder=mkdtempSync(join(tmpdir(),'customer-upgrade-'));let pool:Pool|undefined;
 try{
  assert.equal((await root.query("SELECT current_setting('server_version_num')::int/10000 n")).rows[0].n,17);await root.query(`CREATE DATABASE "${name}"`);
  const child=new URL(target);child.pathname='/'+name;pool=new Pool({connectionString:child.href});const q=pool.query.bind(pool),db=drizzle(pool);
  const journal=JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')),baseline={...journal,entries:journal.entries.filter((e:{idx:number})=>e.idx<=57)};
  mkdirSync(join(folder,'meta'));writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify(baseline));for(const e of baseline.entries)copyFileSync('drizzle/'+e.tag+'.sql',join(folder,e.tag+'.sql'));await migrate(db,{migrationsFolder:folder});
  const user=(await q("INSERT INTO users(email,password_hash,display_name,role,email_verified_at) VALUES('historical@example.invalid','synthetic-preserved-hash','Historical reader','USER',now()) RETURNING id")).rows[0].id;
  await q("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,repeat('a',64),now()+interval '1 hour')",[user]);
  await q("INSERT INTO user_appearance(user_id,avatar_filename,selected_frame,beta_participant,beta_frame_granted,revision) VALUES($1,'12345678-1234-4234-8234-123456789abc.webp','beta_dragon_2026',true,true,4)",[user]);
  const books:number[]=[];
  for(const [i,mode]of ['WHOLE','SINGLE','MULTI'].entries()){
   const id=(await q("INSERT INTO comics(slug,title,source_url) VALUES($1,$2,'https://example.invalid/read') RETURNING id",['historical-'+mode,mode])).rows[0].id;books.push(id);
   await q('INSERT INTO comic_reading_settings(comic_id,mode,total_pages,revision) VALUES($1,$2,$3,1)',[id,mode,i===0?20:null]);
   await q("INSERT INTO user_comics(user_id,comic_id,in_library,rating_plot,personal_note) VALUES($1,$2,true,4,'Private historical note')",[user,id]);
   if(i===0){await q('INSERT INTO whole_comic_progress(user_id,comic_id,pages,revision) VALUES($1,$2,7,3)',[user,id]);continue;}
   for(const [j,kind,status]of [[0,'MAIN','RELEASED'],[1,'MAIN','SCHEDULED'],[2,'SPECIAL','RELEASED']] as const){
    const chapter=(await q("INSERT INTO chapters(comic_id,display_code,title,sort_order,status,kind,volume_number,source_url) VALUES($1,$2,$3,$4,$5,$6,$7,'https://example.invalid/chapter') RETURNING id",[id,String(j+1),j===0?'Prologue':kind,j,status,kind,i===2?1:null])).rows[0].id;
    if(status==='RELEASED')await q('INSERT INTO user_chapter_reads(user_id,chapter_id,rating) VALUES($1,$2,5)',[user,chapter]);
   }
  }
  await q("INSERT INTO community_reviews(user_id,comic_id,rating_plot,rating_characters,rating_art,rating_depth,rating_world,body) VALUES($1,$2,4,5,4,5,4,'Historical work review')",[user,books[1]]);
  await q("INSERT INTO community_comments(comic_id,author_user_id,request_id,request_digest,body) VALUES($1,$2,$3,repeat('b',64),'Historical discussion')",[books[1],user,randomUUID()]);
  const tables=(await q("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r=>r.tablename as string),columns:Record<string,string[]>={};
  for(const t of tables)columns[t]=(await q("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",[t])).rows.map(r=>r.column_name);
  const snapshot=async()=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,(await q(`SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY to_jsonb(s)::text),'[]') v FROM (SELECT ${columns[t].map(c=>'"'+c+'"').join(',')} FROM "${t}") s`)).rows[0].v])));
  const before=await snapshot(),hashes=(await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  await migrate(db,{migrationsFolder:'drizzle'});assert.deepEqual(await snapshot(),before);
  const after=(await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows;assert.deepEqual(after.slice(0,hashes.length),hashes);assert.equal(after.length,journal.entries.length);
  await migrate(db,{migrationsFolder:'drizzle'});assert.deepEqual(await snapshot(),before);assert.deepEqual((await q('SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id')).rows,after);
  // Old application can still change its canonical registry after additive upgrade.
  await q('UPDATE user_chapter_reads SET rating=3 WHERE user_id=$1',[user]);await q('UPDATE user_comics SET current_chapter=1 WHERE user_id=$1 AND comic_id=$2',[user,books[1]]);
  assert.equal((await q('SELECT beta_frame_granted,selected_frame,revision FROM user_appearance WHERE user_id=$1',[user])).rows[0].revision,4);
  assert.equal((await q('SELECT count(*)::int n FROM user_appearance_events WHERE target_user_id=$1',[user])).rows[0].n,0,'migration never issues the historical award again');
  assert.equal((await q('SELECT pages FROM whole_comic_progress WHERE user_id=$1',[user])).rows[0].pages,7);
 }finally{await pool?.end();await root.query(`DROP DATABASE IF EXISTS "${name}"`);await root.end();rmSync(folder,{recursive:true});}
});
