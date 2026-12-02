/** Compiled app + disposable PG17 only. Never uses production accounts or mail. */
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
const target = new URL(process.env.PRESENTATION_TEST_DATABASE_URL ?? '');
const local = target.hostname === '127.0.0.1' && target.port === '55576' && target.username === 'comic_diary_ci' && target.pathname === '/comic_diary_release';
const ci = process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'Flawden/comic-diary' && target.hostname === '127.0.0.1' && target.port === '5432' && target.username === 'comic_diary_ci' && target.pathname === '/comic_diary_release';
if (target.protocol !== 'postgresql:' || (!local && !ci) || target.search || target.hash) throw Error('Refused non-disposable target');
const origin = 'http://127.0.0.1:3120', canonical = 'https://reader.example.invalid';
const { chromium } = createRequire(resolve(process.env.WD_BROWSER_ROOT ?? '../comic-diary-account-beta-controls/.qa/browser-deps', 'package.json'))('playwright-core');
const browser = await chromium.launch({headless:true,...(process.env.TOC_BROWSER_EXECUTABLE ? {executablePath:process.env.TOC_BROWSER_EXECUTABLE} : {channel:'chrome'})});
const pool = new Pool({connectionString:target.href}), q = (s,v=[])=>pool.query(s,v);
const out = resolve(process.env.NOTES_BROWSER_OUTPUT ?? '.qa/notes-browser'); await mkdir(out,{recursive:true});
const result = {status:'PENDING',checks:[],screenshots:[],errors:[],external:[]};
const prefix = 'notes-'+randomUUID(), actors=[], contexts=[], ids=[];
const initial = (await q('SELECT * FROM teahouse_notes ORDER BY id')).rows;
const policy = (await q('SELECT * FROM site_access_policy WHERE id=1')).rows[0];
const controls = (await q('SELECT row_to_json(t) r FROM activation_mail_dispatch_control t UNION ALL SELECT row_to_json(t) FROM password_reset_mail_dispatch_control t')).rows;
const endpoint = '/api/admin/teahouse-notes';
async function context(token,theme='tea',width=1440) {
  const c=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce'}); contexts.push(c);
  await c.addCookies([{name:'comic-diary-theme',value:theme,url:origin},...(token ? [{name:'comic_diary_session',value:token,url:origin}] : [])]);
  await c.route('**/*',async r=>{
    const req=r.request(),url=new URL(req.url());
    if(url.origin!==origin) {result.external.push(url.origin); return r.abort();}
    if(url.pathname.startsWith('/api/')) {
      const headers={...(await req.allHeaders()),host:'reader.example.invalid','x-real-ip':'192.0.2.90'};
      if(!['GET','HEAD'].includes(req.method())) headers.origin=canonical;
      const response=await c.request.fetch(req.url(),{method:req.method(),headers,data:req.postDataBuffer(),maxRedirects:0});
      return r.fulfill({response});
    }
    return r.continue();
  });
  c.on('page',p=>p.on('pageerror',e=>result.errors.push(e.message)));return c;
}
async function api(c,method,body,expected=200,extra={}) {
  const r=await c.request.fetch(origin+endpoint,{method,headers:{Host:'reader.example.invalid',Origin:canonical,...extra},...(body!==undefined?{data:body}:{}),maxRedirects:0});
  assert.equal(r.status(),expected,`${method} ${await r.text()}`); return r.json();
}
const base={placement:'CATALOG',title:'Тёплая записка',body:'Чай и истории.\nВторая строка.',enabled:true,sortOrder:0,startMinute:null,endMinute:null};
try {
  assert.equal((await q("SELECT current_setting('server_version_num')::int/10000 n")).rows[0].n,17);
  for(const role of ['ADMIN','EDITOR','USER']) {
    const user=(await q("INSERT INTO users(email,password_hash,display_name,role,email_verified_at) VALUES($1,'unused-synthetic','Проверка записок',$2,now()) RETURNING id",[prefix+'-'+role+'@example.invalid',role])).rows[0].id;
    const token=randomBytes(32).toString('base64url');
    await q("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",[user,createHash('sha256').update(token).digest('hex')]);
    actors.push({id:user,token});
  }
  await q('UPDATE site_access_policy SET beta_only=false WHERE id=1');
  const admin=await context(actors[0].token), anon=await context();
  await api(anon,'GET',undefined,401); await api(anon,'POST',base,401);
  for(const actor of actors.slice(1)) {
    const c=await context(actor.token);
    for(const [method,body] of [['GET',undefined],['POST',base],['PATCH',{id:initial[0].id,revision:1,note:base}],['DELETE',{id:initial[0].id,revision:1}]]) await api(c,method,body,403);
    const p=await c.newPage();await p.goto(origin+'/admin/teahouse-notes');assert.equal(await p.getByRole('heading',{name:'Доступ запрещён'}).count(),1);
  }
  await api(admin,'POST',base,403,{Origin:'https://evil.example.invalid'});
  for(const bad of [{...base,title:''},{...base,body:'x'.repeat(1001)},{...base,startMinute:2,endMinute:2},{...base,startMinute:1},{...base,id:999}]) await api(admin,'POST',bad,400);
  result.checks.push('SERVER_AUTH_USER_EDITOR_ADMIN_CSRF_STRICT_VALIDATION');

  const created=await api(admin,'POST',base,201);ids.push(created.id);
  const races=await Promise.all([1,2].map(n=>admin.request.patch(origin+endpoint,{headers:{Host:'reader.example.invalid',Origin:canonical},data:{id:created.id,revision:created.revision,note:{...base,title:'Конкурентная правка '+n}}})));
  assert.deepEqual(races.map(r=>r.status()).sort(),[200,409]);
  let latest=(await api(admin,'GET')).find(n=>n.id===created.id);assert.equal(latest.revision,2);
  await api(admin,'PATCH',{id:created.id,revision:1,note:base},409);
  await api(admin,'DELETE',{id:created.id,revision:1},409);
  const before=(await q('SELECT * FROM teahouse_notes WHERE id=$1',[created.id])).rows;
  await q(`CREATE FUNCTION notes_qa_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic rollback'; END $$`);
  await q(`CREATE TRIGGER notes_qa_failure BEFORE INSERT ON teahouse_note_events FOR EACH ROW EXECUTE FUNCTION notes_qa_fail()`);
  try { await api(admin,'PATCH',{id:created.id,revision:2,note:{...base,title:'Не сохранять'}},503); }
  finally {await q('DROP TRIGGER notes_qa_failure ON teahouse_note_events');await q('DROP FUNCTION notes_qa_fail()');}
  assert.deepEqual((await q('SELECT * FROM teahouse_notes WHERE id=$1',[created.id])).rows,before);
  await assert.rejects(q('UPDATE teahouse_notes SET start_minute=1,end_minute=NULL WHERE id=$1',[created.id]));
  const events=(await q('SELECT action FROM teahouse_note_events WHERE note_id=$1 ORDER BY id',[created.id])).rows.map(n=>n.action);
  assert.deepEqual(events,['CREATED','UPDATED']);
  result.checks.push('PG17_CONCURRENT_REVISION_REPLAY_CONSTRAINTS_ATOMIC_EVENT_ROLLBACK');

  await q('UPDATE teahouse_notes SET enabled=false WHERE id=ANY($1::int[])',[initial.map(n=>n.id)]);
  latest=await api(admin,'PATCH',{id:created.id,revision:latest.revision,note:{...base,title:'Каталог: чай и истории',body:'<script>window.__notesXss=1</script>\nБуквальный текст.'}});
  const desk=await api(admin,'POST',{...base,placement:'ADMIN',title:'На столике администратора'},201);ids.push(desk.id);
  for(const theme of ['tea','paper','night']) for(const width of [320,390,1440]) {
    const c=await context(actors[0].token,theme,width),p=await c.newPage();
    await p.goto(origin+'/admin/teahouse-notes');
    await p.getByRole('heading',{name:'Записки чайной',exact:true}).waitFor();
    assert.ok(await p.getByLabel('Заголовок',{exact:true}).isVisible());
    assert.ok(await p.getByLabel('Текст',{exact:true}).isVisible());
    const status=await p.evaluate(()=>({theme:document.documentElement.dataset.theme,overflow:document.documentElement.scrollWidth>innerWidth+1}));assert.equal(status.theme,theme);assert.equal(status.overflow,false);
    const image=resolve(out,theme+'-'+width+'.png');await p.screenshot({path:image,fullPage:true});result.screenshots.push(image);
    await p.goto(origin+'/admin');await p.getByRole('heading',{name:'На столике администратора'}).waitFor();
    assert.equal(await p.getByRole('heading',{name:'Каталог: чай и истории'}).count(),0);
    await p.goto(origin+'/');
    assert.equal(await p.locator('.catalog-editorial-rail-copy').textContent().then(s=>s.includes('Буквальный текст.')),true);
    assert.equal(await p.evaluate(()=>window.__notesXss),undefined);
    assert.equal(await p.locator('.catalog-editorial-rail-copy script').count(),0);
  }
  result.checks.push('TEA_PAPER_NIGHT_320_390_1440_PLACEMENT_PLAIN_TEXT_NO_OVERFLOW');

  const p=await admin.newPage();await p.goto(origin+'/admin/teahouse-notes');
  await p.getByLabel('Заголовок',{exact:true}).fill('Создано через форму');await p.getByLabel('Текст',{exact:true}).fill('Вечерняя записка');
  await p.getByLabel('Только в определённое время',{exact:true}).check();
  await p.getByLabel('С',{exact:true}).fill('22:00');await p.getByLabel('До',{exact:true}).fill('06:00');
  await p.getByLabel('Время для проверки (МСК)').fill('23:30');await p.getByText('В это время показывается',{exact:true}).waitFor();
  await p.getByLabel('Время для проверки (МСК)').fill('12:00');await p.getByText('В это время скрыта',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Сохранить записку',exact:true}).click();await p.getByRole('status').filter({hasText:'Записка сохранена'}).waitFor();
  let formNote=(await api(admin,'GET')).find(n=>n.title==='Создано через форму');assert.ok(formNote);ids.push(formNote.id);
  const card=p.locator('.notes-list article').filter({has:p.getByRole('heading',{name:'Создано через форму',exact:true})});
  await card.getByRole('button',{name:'Редактировать',exact:true}).click();
  await p.getByLabel('Заголовок',{exact:true}).fill('Изменено через форму');
  await p.getByLabel('Показывать записку',{exact:true}).uncheck();
  await p.getByRole('button',{name:'Сохранить записку',exact:true}).click();await p.getByRole('status').filter({hasText:'Записка сохранена'}).waitFor();
  formNote=(await api(admin,'GET')).find(n=>n.id===formNote.id);assert.equal(formNote.enabled,false);assert.equal(formNote.revision,2);
  p.once('dialog',d=>d.accept());await p.locator('.notes-list article').filter({has:p.getByRole('heading',{name:'Изменено через форму',exact:true})}).getByRole('button',{name:'Удалить',exact:true}).click();
  await p.getByRole('status').filter({hasText:'Записка удалена'}).waitFor();await api(admin,'DELETE',{id:formNote.id,revision:2},404);
  result.checks.push('BROWSER_CREATE_EDIT_DISABLE_PREVIEW_OVERNIGHT_DELETE');

  const now=new Date(),minute=(now.getUTCHours()*60+now.getUTCMinutes()+180)%1440;
  latest=await api(admin,'PATCH',{id:latest.id,revision:latest.revision,note:{...base,startMinute:minute,endMinute:(minute+2)%1440,title:'Исчезает после диапазона'}});
  const timed=await context(actors[0].token),tp=await timed.newPage();
  // Wait for the real effect, not merely SSR markup. Simulate OS sleep by moving
  // wall time only; performance.now and interval scheduling remain unchanged.
  await tp.addInitScript(()=>{
    const nativeNow=Date.now.bind(Date),nativeInterval=window.setInterval.bind(window);let offset=0;
    Date.now=()=>nativeNow()+offset;
    window.setInterval=(callback,delay,...args)=>{
      const id=nativeInterval(callback,delay,...args);
      if(delay===12000)window.__qaNotesTimerReady=true;
      return id;
    };
    window.__qaResumeNotes=()=>{offset=144000;document.dispatchEvent(new Event('visibilitychange'));};
  });
  await tp.goto(origin+'/');await tp.waitForFunction(()=>window.__qaNotesTimerReady===true);
  assert.equal(await tp.locator('.catalog-editorial-rail-copy').count(),1);
  await tp.evaluate(()=>window.__qaResumeNotes());
  await tp.locator('.catalog-editorial-rail-copy').waitFor({state:'detached'});
  await api(admin,'DELETE',{id:latest.id,revision:latest.revision});await p.goto(origin+'/');
  assert.equal(await p.locator('.catalog-editorial-rail-copy').count(),0);assert.equal(await p.locator('.catalog-rail-reader').count(),1);
  await api(admin,'DELETE',{id:desk.id,revision:desk.revision});await p.goto(origin+'/admin');assert.equal(await p.locator('.admin-dashboard-guidance').count(),0);
  result.checks.push('DEVICE_SLEEP_RESUME_TIME_EXPIRY_EMPTY_COLLECTION_NO_RESURRECTED_DEFAULTS');
  assert.deepEqual(result.errors,[]);assert.deepEqual(result.external,[]);
  assert.deepEqual((await q('SELECT row_to_json(t) r FROM activation_mail_dispatch_control t UNION ALL SELECT row_to_json(t) FROM password_reset_mail_dispatch_control t')).rows,controls);
  result.status='PASS';
} catch(e) {result.status='FAIL';result.failure=String(e);throw e;}
finally {
  await writeFile(resolve(out,'RESULTS.json'),JSON.stringify(result,null,2));
  for(const c of contexts)await c.close();await browser.close();
  for(const row of initial)await q('UPDATE teahouse_notes SET enabled=$1 WHERE id=$2',[row.enabled,row.id]);
  await q('DELETE FROM teahouse_note_events WHERE actor_user_id=ANY($1::int[])',[actors.map(a=>a.id)]);
  await q('DELETE FROM teahouse_notes WHERE id=ANY($1::int[])',[ids]);
  await q('UPDATE site_access_policy SET beta_only=$1 WHERE id=1',[policy.beta_only]);
  await q('DELETE FROM users WHERE id=ANY($1::int[])',[actors.map(a=>a.id)]);await pool.end();console.log(JSON.stringify(result));
}
