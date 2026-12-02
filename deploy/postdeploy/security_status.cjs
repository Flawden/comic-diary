/* eslint-disable @typescript-eslint/no-require-imports -- Read-only node stdin probe inside the deployed container. */
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {Client}=require('pg');
const expected=process.argv[2];
assert.match(expected??'',/^[a-f0-9]{40}$/);
const c=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,statement_timeout:10000});
(async()=>{
 await c.connect();
 try{
  await c.query('BEGIN READ ONLY');
  const journal=JSON.parse(fs.readFileSync('drizzle/meta/_journal.json','utf8')).entries;
  const rows=(await c.query('SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  assert.equal(rows.length,58);assert.equal(rows.length,journal.length);assert.equal(journal[55].tag,'0055_invitation_email_redaction');assert.equal(journal[56].tag,'0056_teahouse_notes');assert.equal(journal.at(-1).tag,'0057_whole_comics');
  rows.forEach((row,i)=>assert.equal(row.hash,crypto.createHash('sha256').update(fs.readFileSync('drizzle/'+journal[i].tag+'.sql')).digest('hex')));
  const activation=(await c.query('SELECT enabled,generation,pilot_id,pilot_outbox_id,pilot_dispatch_used_at,pilot_closed_at FROM activation_mail_dispatch_control WHERE id=1')).rows[0];
  const recovery=(await c.query('SELECT enabled,generation FROM password_reset_mail_dispatch_control WHERE id=1')).rows[0];
  assert.equal(activation.enabled,true);assert.equal(activation.generation,3);assert.equal(recovery.enabled,true);assert.equal(recovery.generation,1);
  assert.equal(activation.pilot_id,'e2ace856-12e7-4ea6-89a6-40f41ed63fa0');assert.equal(activation.pilot_outbox_id,1);assert.ok(activation.pilot_dispatch_used_at);assert.ok(activation.pilot_closed_at);
  const names='PASSWORD_RESET_REQUEST_ENABLED PASSWORD_RESET_REQUEST_MAIL_READY PASSWORD_RESET_REDEEM_ENABLED AUTH_RECOVERY_WORKER_ENABLED AUTH_RECOVERY_DISPATCH_ENABLED AUTH_RECOVERY_SENDER_VERIFIED AUTH_RECOVERY_RESEND_CONFIG_READY REGISTRATION_ENABLED REGISTRATION_ACTIVATION_REDEEM_ENABLED AUTH_ACTIVATION_RESEND_CONFIG_READY AUTH_ACTIVATION_SENDER_VERIFIED AUTH_ACTIVATION_DISPATCH_ENABLED AUTH_ACTIVATION_WORKER_ENABLED AUTH_ACTIVATION_OPERATOR_CONTROL_ENABLED AUTH_LEGACY_EMAIL_VERIFICATION_ENABLED AUTH_LEGACY_EMAIL_VERIFICATION_REQUEST_ENABLED AUTH_BETA_INVITATION_REGISTRATION_ENABLED AUTH_BETA_INVITATION_DISPATCH_ENABLED'.split(' ');
  for(const name of names)assert.equal(process.env[name],['REGISTRATION_ENABLED','AUTH_LEGACY_EMAIL_VERIFICATION_REQUEST_ENABLED'].includes(name)?'false':'true');
  const policy=(await c.query('SELECT public_registration,beta_only,revision FROM site_access_policy WHERE id=1')).rows[0];
  assert.equal(policy.public_registration,false);assert.equal(policy.beta_only,true);
  const redaction=(await c.query('SELECT count(*)::int n FROM beta_registration_invitations i JOIN users u ON i.pending_user_id=u.id WHERE u.deleted_at IS NOT NULL AND i.email_redacted_at IS NULL')).rows[0].n;
  assert.equal(redaction,0);
  await c.query('ROLLBACK');
  const ready=await (await fetch('http://127.0.0.1:3000/api/health/ready')).json();assert.equal(ready.status,'ready');assert.equal(ready.commit,expected);assert.equal(process.env.COMIC_DIARY_BUILD_SHA,expected);
  console.log(JSON.stringify({status:'PASS',sha:expected,migrations:rows.length,lastMigration:journal.at(-1).tag,historicalHashesMatch:true,authFlagsPreserved:true,gates:{activation:{enabled:activation.enabled,generation:activation.generation},recovery},pilotClosedAndSpent:true,siteAccess:policy,deletedAccountInvitationsUnredacted:redaction}));
 }finally{await c.end();}
})().catch(()=>{console.error('READ_ONLY_SECURITY_STATUS=FAIL; DETAILS_SUPPRESSED');process.exitCode=1;});
