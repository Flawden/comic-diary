import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import sharp from 'sharp';
import {qaRoot,qaContainer,qaImage} from './holiday-qa-target.mjs';
const root=qaRoot(process.env.HOLIDAY_QA_ROOT??'.qa/holiday/fullapp');
const {url}=JSON.parse(await readFile(root+'/connection.json','utf8'));
const u=new URL(url);assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'15479');assert.equal(u.username,'holiday_qa');assert.equal(u.pathname,'/holiday_qa');
qaContainer(process.env.HOLIDAY_QA_CONTAINER??'dracoteka-holiday-qa');
const inController=process.env.HOLIDAY_QA_CONTROLLER_MODE==='true';
const inspection=inController?JSON.parse(await readFile(root+'/owned-container.json','utf8')):JSON.parse(execFileSync('docker',['inspect',qaContainer(process.env.HOLIDAY_QA_CONTAINER??'dracoteka-holiday-qa')],{encoding:'utf8'}))[0];
assert.equal(inspection.Config.Labels['dracoteka.scope'],'holiday-isolated-qa');
const pool=new pg.Pool({connectionString:url});
try{
 assert.equal((await pool.query('SELECT current_database() n')).rows[0].n,'holiday_qa');
 assert.equal((await pool.query("SELECT current_setting('server_version_num')::int/10000 n")).rows[0].n,17);
 if(inController){
  const hashes=(await pool.query('SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  const journal=JSON.parse(await readFile('drizzle/meta/_journal.json','utf8')).entries;
  assert.equal(hashes.length,58);assert.equal(journal.length,58);
  for(let i=0;i<hashes.length;i++)assert.equal(hashes[i].hash,createHash('sha256').update(await readFile('drizzle/'+journal[i].tag+'.sql')).digest('hex'));
  assert.equal((await pool.query('SELECT count(*)::int n FROM users')).rows[0].n,0,'fresh synthetic fixture only');
 }else if(process.env.HOLIDAY_QA_IMAGE){
  assert.equal((await pool.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'fresh isolated DB only');
  const image=qaImage(process.env.HOLIDAY_QA_IMAGE),network=process.env.HOLIDAY_QA_NETWORK;
  assert.match(network??'',/^holiday-image-[a-f0-9-]{36}$/);
  const inside=new URL(url);inside.hostname='holiday-db';inside.port='5432';
  await writeFile(root+'/migration.env','DATABASE_URL='+inside.href+'\n',{mode:0o600});
  execFileSync('docker',['run','--rm','--network',network,'--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--env-file',root+'/migration.env',image,'node','scripts/migrate-production.mjs'],{stdio:['ignore','pipe','pipe']});
 }else{
  assert.equal((await pool.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'fresh isolated DB only');
  execFileSync(process.execPath,['scripts/migrate-production.mjs'],{env:{...process.env,DATABASE_URL:url},stdio:['ignore','pipe','pipe']});
 }
 const pass=randomBytes(24).toString('base64url');
 const token=randomBytes(32).toString('base64url');
 const name=randomUUID();
 const user=(await pool.query("INSERT INTO users(email,password_hash,display_name,email_verified_at) VALUES($1,'synthetic-unused','Праздничная проверка',now()) RETURNING id",['holiday-'+name+'@example.invalid'])).rows[0].id;
 await pool.query('INSERT INTO user_appearance(user_id,beta_participant) VALUES($1,true)',[user]);
 await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '2 hours')",[user,createHash('sha256').update(token).digest('hex')]);
 await pool.query('UPDATE site_access_policy SET beta_only=true WHERE id=1');
 const cat=(await pool.query("INSERT INTO categories(name,slug) VALUES('Проверка оформления',$1) RETURNING id",['holiday-'+name])).rows[0].id;
 const media=root+'/media';await mkdir(media+'/covers',{recursive:true});
 const filename=name+'.webp';
 await sharp({create:{width:480,height:720,channels:3,background:'#174035'}}).composite([{input:Buffer.from('<svg width="480" height="720"><circle cx="240" cy="270" r="100" fill="#d5b16a"/><text x="240" y="500" text-anchor="middle" fill="#ffffff" font-size="36">Проверка обложки</text></svg>')}]).webp().toFile(media+'/covers/'+filename);
 const book=(await pool.query("INSERT INTO comics(slug,title,cover_url,category_id,visibility,publication_status) VALUES($1,'Зимняя тестовая история',$2,$3,'SHARED','PUBLISHED') RETURNING id",['holiday-'+name,'/media/covers/'+filename,cat])).rows[0].id;
 await pool.query("INSERT INTO comics(slug,title,category_id,visibility,publication_status) VALUES($1,'История без обложки',$2,'SHARED','PUBLISHED')",['holiday-empty-'+name,cat]);
 await pool.query("INSERT INTO comics(slug,title,cover_url,category_id,visibility,publication_status) SELECT $1||'-extra-'||n,'Праздничная проверка '||lpad(n::text,2,'0'),CASE WHEN n%3=0 THEN NULL ELSE $2 END,$3,'SHARED','PUBLISHED' FROM generate_series(1,10)n",['holiday-'+name,'/media/covers/'+filename,cat]);
 await pool.query("INSERT INTO user_comics(user_id,comic_id,status) VALUES($1,$2,'READING')",[user,book]);
 await pool.query("CREATE ROLE holiday_runtime LOGIN PASSWORD '"+pass+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT");
 await pool.query('GRANT USAGE ON SCHEMA public,drizzle TO holiday_runtime');
 await pool.query('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO holiday_runtime');
 await pool.query('GRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO holiday_runtime');
 await pool.query('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO holiday_runtime');
 const runtime=new URL(url);runtime.username='holiday_runtime';runtime.password=pass;
 await writeFile(root+'/fixture-private.json',JSON.stringify({runtimeUrl:runtime.href,token,user,slug:'holiday-'+name,mediaRoot:process.cwd()+'/'+media}),{mode:0o600});
 console.log(JSON.stringify({status:'PASS',migrations:(await pool.query('SELECT count(*)::int n FROM drizzle.__drizzle_migrations')).rows[0].n,users:1,books:12,media:1,runtimeUnprivileged:true}));
}finally{await pool.end();}
