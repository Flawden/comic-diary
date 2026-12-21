/* Run with node stdin ONLY inside the closed G4 app. No private values logged. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { Client } = require('pg');
let phase = 'isolation';
(async () => {
  assert.equal(process.env.CD07_ISOLATED_RESTORE, 'true');
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.username, 'production_runtime');
  assert.equal(url.pathname, '/production_restore');
  assert.equal(url.hostname, 'db');
  assert(!process.env.RESEND_API_KEY);
  for (const [k,v] of Object.entries(process.env))
    if (/^(AUTH_|REGISTRATION_|PASSWORD_RESET_)/.test(k) && /(_ENABLED|_READY|_VERIFIED)$/.test(k)) assert.equal(v,'false');
  const c = new Client({connectionString:url.href}); await c.connect();
  try {
    phase = 'privileges';
    const role = (await c.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert(Object.values(role).every(v=>v===false));
    for (const sql of ['CREATE TABLE public.g4_unauthorized(id int)', 'CREATE ROLE g4_unauthorized']) {
      await c.query('BEGIN'); let denied=false;
      try { await c.query(sql); } catch (e) { denied=e.code==='42501'; }
      finally { await c.query('ROLLBACK'); }
      assert(denied);
    }
    phase = 'migration-hashes';
    const rows=(await c.query('SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
    const journal=JSON.parse(fs.readFileSync('drizzle/meta/_journal.json')).entries;
    assert.equal(rows.length,58); assert.equal(journal.length,58);
    rows.forEach((r,i)=>assert.equal(r.hash,crypto.createHash('sha256').update(fs.readFileSync('drizzle/'+journal[i].tag+'.sql')).digest('hex')));
    phase = 'sequences'; let sequences=0;
    // Migration metadata is read-only for runtime; its owner's sequence is checked separately.
    const cols=(await c.query("SELECT table_schema,table_name,column_name,pg_get_serial_sequence(quote_ident(table_schema)||'.'||quote_ident(table_name),column_name) seq FROM information_schema.columns WHERE table_schema='public' AND column_default LIKE 'nextval(%' ORDER BY table_name,column_name")).rows;
    for (const r of cols) {
      assert.match(r.seq,/^[a-zA-Z0-9_.]+$/);
      const state=(await c.query(`SELECT last_value,is_called FROM ${r.seq}`)).rows[0];
      const max=(await c.query(`SELECT max("${r.column_name}") v FROM "${r.table_schema}"."${r.table_name}"`)).rows[0].v;
      assert(max===null || BigInt(state.last_value)+(state.is_called?0n:1n)>=BigInt(max)); sequences++;
    }
    phase='password-login';
    const user=(await c.query("SELECT u.* FROM users u WHERE u.is_active AND u.role='ADMIN' AND (u.verification_required_at IS NULL OR u.email_verified_at IS NOT NULL) AND EXISTS(SELECT 1 FROM user_comics uc WHERE uc.user_id=u.id) ORDER BY u.id LIMIT 1")).rows[0];assert(user);
    const diary=(await c.query('SELECT * FROM user_comics WHERE user_id=$1 ORDER BY comic_id LIMIT 1',[user.id])).rows[0];
    const pw=crypto.randomBytes(32).toString('base64url');
    const hash=await require('@node-rs/argon2').hash(pw,{memoryCost:19456,timeCost:2,parallelism:1,outputLen:32});
    let cookie;
    const req=(path,body,headers={})=>fetch('http://127.0.0.1:3000'+path,{method:body===undefined?'GET':'POST',body,headers:{Host:'dracoteka.com',Origin:'https://dracoteka.com','X-Real-IP':'192.0.2.245',...headers,...(cookie?{Cookie:cookie}:{})},redirect:'manual',signal:AbortSignal.timeout(30000)});
    try {
      await c.query('UPDATE users SET password_hash=$1 WHERE id=$2',[hash,user.id]);
      const login=await req('/api/auth/login',JSON.stringify({email:user.email,password:pw}),{'Content-Type':'application/json'});
      phase='password-login-status-'+login.status;
      if(login.status!==200){const body=await login.json();if(/^[a-z_]{1,60}$/.test(body.error||''))phase+='-'+body.error;}
      assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];assert.match(cookie,/^comic_diary_session=/);assert(login.headers.get('set-cookie').toLowerCase().includes('secure'));
      assert.equal((await req('/account')).status,200);
      phase='diary-write-read';
      const note='closed-g4-'+crypto.randomUUID();
      const form=new FormData();form.set('intent','update-diary');form.set('comicId',String(diary.comic_id));form.set('personalNote',note);
      for (const [key,col] of Object.entries({ratingPlot:'rating_plot',ratingCharacters:'rating_characters',ratingArt:'rating_art',ratingDepth:'rating_depth',ratingWorld:'rating_world'}))form.set(key,diary[col]===null?'':String(diary[col]));
      assert.equal((await req('/api/library/reading-state',form)).status,303);
      assert.equal((await c.query('SELECT personal_note FROM user_comics WHERE user_id=$1 AND comic_id=$2',[user.id,diary.comic_id])).rows[0].personal_note,note);
      const exported=await req('/api/account/export');assert.equal(exported.status,200);assert((await exported.text()).includes(note));
      phase='logout';assert.equal((await req('/api/auth/logout','')).status,200);
      assert.equal((await req('/api/account/export')).status,401);
    } finally {
      await c.query('UPDATE users SET password_hash=$1 WHERE id=$2',[user.password_hash,user.id]);
      await c.query('UPDATE user_comics SET personal_note=$1,updated_at=$2 WHERE user_id=$3 AND comic_id=$4',[diary.personal_note,diary.updated_at,user.id,diary.comic_id]);
    }
    console.log(JSON.stringify({status:'PASS',runtimeRole:role,ddlDenied:true,migrationHashes:58,sequencesChecked:sequences,passwordLogin:true,secureSessionCookie:true,authenticatedAccount:true,diaryWriteReadExport:true,logoutRevoked:true,originalPasswordAndNoteRestored:true,rateLimitAuditAndSequenceTestEffectsRemainOnlyInClosedCopy:true,mailDisabled:true}));
  } finally {await c.end();}
})().catch(error=>{console.error(JSON.stringify({status:'STOP',phase,errorType:error.name,code:error.code}));process.exitCode=1;});
