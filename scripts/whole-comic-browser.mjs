/** Compiled app, disposable PG17, synthetic readers, no provider or external-source traffic. */
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {Pool} from 'pg';
import sharp from 'sharp';
const target=new URL(process.env.PRESENTATION_TEST_DATABASE_URL??'');
const local=target.hostname==='127.0.0.1'&&target.port==='55576'&&target.username==='comic_diary_ci'&&target.pathname==='/comic_diary_release';
const ci=process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='Flawden/comic-diary'&&target.hostname==='127.0.0.1'&&target.port==='5432'&&target.username==='comic_diary_ci'&&target.pathname==='/comic_diary_release';
if(target.protocol!=='postgresql:'||(!local&&!ci)||target.search||target.hash)throw Error('Refused non-disposable target');
const origin='http://127.0.0.1:3120',canonical='https://reader.example.invalid';
const {chromium}=createRequire(resolve(process.env.WD_BROWSER_ROOT??'../comic-diary-account-beta-controls/.qa/browser-deps','package.json'))('playwright-core');
const browser=await chromium.launch({headless:true,...(process.env.TOC_BROWSER_EXECUTABLE?{executablePath:process.env.TOC_BROWSER_EXECUTABLE}:{channel:'chrome'})});
const pool=new Pool({connectionString:target.href}),q=(s,v=[])=>pool.query(s,v),prefix='whole-'+randomUUID(),users=[],books=[],contexts=[];
const out=resolve(process.env.WHOLE_BROWSER_OUTPUT??'.qa/whole-browser');await mkdir(out,{recursive:true});
const result={status:'PENDING',checks:[],screenshots:[],errors:[],external:[]};
const policy=(await q('SELECT * FROM site_access_policy WHERE id=1')).rows[0];
const gates=(await q('SELECT row_to_json(t) r FROM activation_mail_dispatch_control t UNION ALL SELECT row_to_json(t) FROM password_reset_mail_dispatch_control t')).rows;
async function context(token,theme='tea',width=1440){
 const c=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce'});contexts.push(c);
 await c.addCookies([{name:'comic-diary-theme',value:theme,url:origin},...(token?[{name:'comic_diary_session',value:token,url:origin}]:[])]);
 await c.route('**/*',async r=>{const req=r.request(),url=new URL(req.url());
  if(url.origin!==origin){result.external.push(url.origin);return r.abort();}
  if(url.pathname.startsWith('/api/')){const headers={...(await req.allHeaders()),host:'reader.example.invalid','x-real-ip':'192.0.2.86'};if(!['GET','HEAD'].includes(req.method()))headers.origin=canonical;
   const response=await c.request.fetch(req.url(),{method:req.method(),headers,data:req.postDataBuffer(),maxRedirects:0});return r.fulfill({response});}
  return r.continue();});c.on('page',p=>p.on('pageerror',e=>result.errors.push(e.message)));return c;
}
// Browser pages can still be fetching review summaries after their assertions.
// Drain the owned route handlers before disposing their APIRequestContext;
// do not swallow handler errors or abandon requests with ignoreErrors.
async function closeContext(c){
 await c.unrouteAll({behavior:'wait'});
 await c.close();
 const index=contexts.indexOf(c);if(index>=0)contexts.splice(index,1);
}
async function api(c,path,method='GET',data,expected=200,extra={}){
 const r=await c.request.fetch(origin+path,{method,headers:{Host:'reader.example.invalid',Origin:canonical,...extra},...(data===undefined?{}:{data}),maxRedirects:0});assert.equal(r.status(),expected,`${method} ${path}: ${await r.text()}`);return r.json();
}
const base={mode:'WHOLE',totalPages:160,readingMinutes:50,pageUrlTemplate:'https://example.invalid/story?page={page}',revision:0,scenes:[]};
try{
 await q('UPDATE site_access_policy SET beta_only=false WHERE id=1');
 for(const role of ['ADMIN','EDITOR','USER','USER']){
  const id=(await q("INSERT INTO users(email,password_hash,display_name,role,email_verified_at) VALUES($1,'unused-synthetic','Проверка цельного комикса',$2,now()) RETURNING id",[prefix+'-'+users.length+'@example.invalid',role])).rows[0].id,token=randomBytes(32).toString('base64url');
  await q("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",[id,createHash('sha256').update(token).digest('hex')]);users.push({id,token});
 }
 for(const kind of ['whole','old','private','draft'])books.push((await q("INSERT INTO comics(slug,title,source_url,cover_url,visibility,owner_user_id,publication_status) VALUES($1,$2,'https://example.invalid/source','/demo/covers/tea.svg',$3,$4,$5) RETURNING id",[prefix+'-'+kind,'Цельная история '+kind,kind==='private'?'PRIVATE':'SHARED',kind==='private'?users[2].id:null,kind==='draft'?'HIDDEN':'PUBLISHED'])).rows[0].id);
 const [whole,old,privateId,draft]=books,endpoint=`/api/admin/catalog/comics/${whole}/reading`,admin=await context(users[0].token),editor=await context(users[1].token),reader=await context(users[2].token),other=await context(users[3].token),anon=await context();
 await q("INSERT INTO chapters(comic_id,display_code,title,sort_order,status) VALUES($1,'1','Старая глава',0,'RELEASED')",[old]);
 for(const actor of users.slice(2))await q('INSERT INTO user_comics(user_id,comic_id) VALUES($1,$2)',[actor.id,whole]);
 await api(anon,endpoint,'GET',undefined,401);await api(reader,endpoint,'GET',undefined,403);await api(reader,endpoint,'PUT',base,403);
 await api(editor,`/api/admin/catalog/comics/${privateId}/reading`,'GET',undefined,404);
 await api(editor,endpoint,'PUT',base,403,{Origin:'https://evil.example.invalid'});
 await api(editor,`/api/admin/catalog/comics/${old}/reading`,'PUT',base,409);
 await api(editor,endpoint,'PUT',{...base,totalPages:0},400);
 const uploads={};
 for(const [variant,width,height] of [['desktop',1600,800],['mobile',900,900],['wide',2400,900]]){
  const bytes=await sharp({create:{width:2400,height:1000,channels:3,background:variant==='mobile'?'#9c572c':'#385d4c'}}).png().toBuffer();
  const r=await editor.request.post(origin+'/api/admin/media/whole-scenes',{headers:{Host:'reader.example.invalid',Origin:canonical},multipart:{comicId:String(whole),variant,file:{name:'scene.png',mimeType:'image/png',buffer:bytes}}});assert.equal(r.status(),200,await r.text());const saved=await r.json();uploads[variant]=saved.publicUrl;
  const image=await reader.request.get(origin+saved.publicUrl);assert.equal(image.status(),200);const metadata=await sharp(await image.body()).metadata();assert.equal(metadata.width,width);assert.equal(metadata.height,height);assert.equal(metadata.format,'webp');
 }
 const invalid=await reader.request.post(origin+'/api/admin/media/whole-scenes',{headers:{Host:'reader.example.invalid',Origin:canonical},multipart:{comicId:String(whole),variant:'desktop',file:{name:'x.png',mimeType:'image/png',buffer:Buffer.from('<svg/>')}}});assert.equal(invalid.status(),403);
 const corrupt=await editor.request.post(origin+'/api/admin/media/whole-scenes',{headers:{Host:'reader.example.invalid',Origin:canonical},multipart:{comicId:String(whole),variant:'desktop',file:{name:'x.png',mimeType:'image/png',buffer:Buffer.from('<svg onload="alert(1)"/>')}}});assert.equal(corrupt.status(),400);
 // Eleven stages/all variants exercise the full settings payload beyond 4 KiB.
 const allScenes=Array.from({length:11},(_,n)=>({threshold:n*10,...uploads}));
 await api(editor,endpoint,'PUT',{...base,scenes:allScenes});
 let settings=await api(admin,endpoint);assert.equal(settings.revision,1);assert.equal(settings.scenes.length,11);
 const concurrent=await Promise.all([1,2].map(n=>admin.request.put(origin+endpoint,{headers:{Host:'reader.example.invalid',Origin:canonical},data:{...settings,readingMinutes:50+n}})));assert.deepEqual(concurrent.map(r=>r.status()).sort(),[200,409]);settings=await api(admin,endpoint);
 // Real audit-write failure must roll back config and scene replacement together.
 const before=(await q('SELECT * FROM comic_reading_settings WHERE comic_id=$1',[whole])).rows;
 await q("CREATE FUNCTION whole_qa_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.details->>'channel'='whole-comic' THEN RAISE EXCEPTION 'synthetic rollback'; END IF; RETURN NEW; END $$");
 await q('CREATE TRIGGER whole_qa_failure BEFORE INSERT ON administrative_audit_events FOR EACH ROW EXECUTE FUNCTION whole_qa_fail()');
 try{await api(admin,endpoint,'PUT',{...settings,readingMinutes:77,scenes:[]},503);}finally{await q('DROP TRIGGER whole_qa_failure ON administrative_audit_events');await q('DROP FUNCTION whole_qa_fail()');}
 assert.deepEqual((await q('SELECT * FROM comic_reading_settings WHERE comic_id=$1',[whole])).rows,before);assert.equal((await api(admin,endpoint)).scenes.length,11);
 // Deliberately missing 20%..90% means 60% uses the last available reached 10%.
 const futureUpload=await editor.request.post(origin+'/api/admin/media/whole-scenes',{headers:{Host:'reader.example.invalid',Origin:canonical},multipart:{comicId:String(whole),variant:'desktop',file:{name:'future.png',mimeType:'image/png',buffer:await sharp({create:{width:1600,height:800,channels:3,background:'#794ac2'}}).png().toBuffer()}}});assert.equal(futureUpload.status(),200);const futureUrl=(await futureUpload.json()).publicUrl;
 settings={...settings,scenes:[{threshold:0,desktop:uploads.desktop,mobile:null,wide:null},{threshold:10,...uploads},{threshold:100,desktop:futureUrl,mobile:null,wide:null}]};await api(admin,endpoint,'PUT',settings);settings=await api(admin,endpoint);
 result.checks.push('USER_EDITOR_ADMIN_CSRF_PRIVATE_BOOK_IMAGE_DECODE_DIMENSIONS_11_STAGES_REVISION_ROLLBACK');
 const progress='/api/library/whole-progress';
 await api(anon,progress,'POST',{comicId:whole,pages:96,revision:0},401);
 for(const pages of [-1,0.5,161,'96'])await api(reader,progress,'POST',{comicId:whole,pages,revision:0},400);
 await api(reader,progress,'POST',{comicId:privateId,pages:1,revision:0},404);await api(reader,progress,'POST',{comicId:draft,pages:1,revision:0},404);
 await api(reader,progress,'POST',{comicId:old,pages:1,revision:0},409);
 const races=await Promise.all([96,97].map(pages=>reader.request.post(origin+progress,{headers:{Host:'reader.example.invalid',Origin:canonical},data:{comicId:whole,pages,revision:0}})));assert.deepEqual(races.map(r=>r.status()).sort(),[200,409]);
 let stored=(await q('SELECT * FROM whole_comic_progress WHERE user_id=$1 AND comic_id=$2',[users[2].id,whole])).rows[0];
 let state=await api(reader,progress,'POST',{comicId:whole,pages:96,revision:stored.revision});assert.equal(state.percent,60);assert.equal(state.scene.threshold,10);
 await api(reader,progress,'POST',{comicId:whole,pages:12,revision:0},409);
 assert.equal((await q('SELECT count(*)::int n FROM whole_comic_progress WHERE user_id=$1',[users[3].id])).rows[0].n,0);
 await api(admin,endpoint,'PUT',{...settings,totalPages:90},409);
 await api(admin,endpoint,'PUT',{...settings,mode:'SINGLE'},409);
 // Numeric legacy and status-only completion APIs cannot fabricate a whole-comic counter.
 for(const fields of [{intent:'set-legacy-progress',count:'160'},{intent:'progress',delta:'1'},{intent:'complete-reading',scope:'STATUS_ONLY',snapshot:'x',mode:'COMPLETE'}]){
  const r=await reader.request.post(origin+'/api/library/reading-state',{headers:{Host:'reader.example.invalid',Origin:canonical,Accept:'application/json'},form:{comicId:String(whole),...fields}});assert.ok(r.status()>=400);
 }
 result.checks.push('PERSONAL_PAGES_RACE_REPLAY_RANGE_CROSS_USER_LEGACY_BYPASS_TOTAL_REDUCTION_GUARDS');
 for(const theme of ['tea','paper','night'])for(const width of [320,390,1440,1800]){
  const c=await context(users[2].token,theme,width),p=await c.newPage();await p.goto(origin+'/comics/'+prefix+'-whole');
  const card=p.locator('[data-whole-story]');await card.getByRole('heading',{name:'Основная история'}).waitFor();
  await card.getByText('96 из 160 стр. · 60%',{exact:true}).waitFor();
  assert.equal(await p.locator('.wd08-row,.reading-progress-v5').count(),0);
  assert.equal(await card.locator('[data-scene-threshold]').getAttribute('data-scene-threshold'),'10');
  assert.equal(await card.locator('img').evaluate(i=>i.currentSrc),origin+uploads[width<640?'mobile':width>=1600?'wide':'desktop']);
  assert.equal(await card.getByRole('link',{name:'Продолжить чтение',exact:true}).getAttribute('href'),'https://example.invalid/story?page=97');
  const content=await p.content();assert.equal(content.includes(futureUrl.split('/').at(-1)),false,'future stage must not enter reader props');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  const image=resolve(out,theme+'-'+width+'.png');await p.screenshot({path:image,fullPage:true});result.screenshots.push(image);await closeContext(c);
 }
 // Real form updates, reset and completion, persisted reload (lost response recovery).
 const p=await reader.newPage();await p.goto(origin+'/comics/'+prefix+'-whole');const card=p.locator('[data-whole-story]');
 await card.getByLabel('Прочитано страниц').fill('160');await card.getByRole('button',{name:'Сохранить прогресс'}).click();await card.getByText('160 из 160 стр. · 100%',{exact:true}).waitFor();await p.reload();assert.equal(await card.locator('[data-scene-threshold]').getAttribute('data-scene-threshold'),'100');
 assert.equal((await q('SELECT status FROM user_comics WHERE user_id=$1 AND comic_id=$2',[users[2].id,whole])).rows[0].status,'COMPLETED');
 await card.getByLabel('Прочитано страниц').fill('0');await card.getByRole('button',{name:'Сохранить прогресс'}).click();await card.getByText('0 из 160 стр. · 0%',{exact:true}).waitFor();
 await p.reload();assert.equal(await card.getByRole('link',{name:'Начать чтение',exact:true}).getAttribute('href'),'https://example.invalid/story?page=1');
 const op=await other.newPage();await op.goto(origin+'/comics/'+prefix+'-whole');await op.locator('[data-whole-story]').getByText('0 из 160 стр. · 0%',{exact:true}).waitFor();
 await p.goto(origin+'/library');assert.ok((await p.locator(`#book-${whole}`).textContent()).includes('0 из 160 стр.'));await p.goto(origin+'/');assert.ok((await p.locator(`#book-${whole}`).textContent()).includes('0 / 160 стр.'));
 const exported=await api(reader,'/api/account/export');assert.ok(JSON.stringify(exported).includes('wholeProgress'));
 result.checks.push('TEA_PAPER_NIGHT_320_390_1440_1800_FORM_RELOAD_RESET_COMPLETE_SCENE_DEVICE_FALLBACK_LIBRARY_EXPORT');
 for(const theme of ['tea','paper','night'])for(const width of [320,390,1440]){
  const c=await context(users[0].token,theme,width),p=await c.newPage();await p.goto(origin+'/admin/comics');
  await p.locator('.admin-studio-item').filter({hasText:prefix+'-whole'}).click();
  const workspace=p.locator('.admin-studio-comic-panel:not([hidden])'),form=workspace.locator('.whole-editor').filter({has:p.locator('summary').filter({hasText:/^Формат истории и обложки прогресса(?: · Есть правки)?$/})});
  await form.locator(':scope > summary').click();await form.getByLabel('Формат комикса').waitFor();
  assert.equal(await form.getByLabel('Формат комикса').inputValue(),'WHOLE');
  const newMinutes=(await form.getByLabel('Время чтения, минут').inputValue())==='66'?67:66;await form.getByLabel('Время чтения, минут').fill(String(newMinutes));await form.getByRole('button',{name:'Сохранить формат и обложки',exact:true}).click();
  await form.getByRole('status').filter({hasText:'Формат и обложки сохранены.'}).waitFor();
  assert.equal((await api(admin,endpoint)).readingMinutes,newMinutes);
  assert.equal(await workspace.locator('.admin-studio-chapters-panel').isVisible(),false);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  const image=resolve(out,'admin-'+theme+'-'+width+'.png');await p.screenshot({path:image,fullPage:true});result.screenshots.push(image);await closeContext(c);
 }
 result.checks.push('ADMIN_EDITOR_FORMAT_FORM_SAVE_NO_NESTED_FORM_3_THEMES_MOBILE_DESKTOP');

 assert.deepEqual(result.errors,[]);assert.deepEqual(result.external,[]);assert.deepEqual((await q('SELECT row_to_json(t) r FROM activation_mail_dispatch_control t UNION ALL SELECT row_to_json(t) FROM password_reset_mail_dispatch_control t')).rows,gates);
 result.status='PASS';console.log('WHOLE_COMIC_BROWSER=PASS');
}catch(e){result.status='FAIL';result.failure=String(e.stack??e);console.error(e);process.exitCode=1;}
finally{
 for(const c of [...contexts])await closeContext(c);
 await browser.close();await q('UPDATE site_access_policy SET public_registration=$1,beta_only=$2,revision=$3,updated_at=$4 WHERE id=1',[policy.public_registration,policy.beta_only,policy.revision,policy.updated_at]);
 await q('DELETE FROM administrative_audit_events WHERE actor_user_id=ANY($1::int[])',[users.map(u=>u.id)]);
 await q('DELETE FROM comics WHERE id=ANY($1::int[])',[books]);await q('DELETE FROM users WHERE id=ANY($1::int[])',[users.map(u=>u.id)]);await pool.end();await writeFile(resolve(out,'RESULTS.json'),JSON.stringify(result,null,2)+'\n');
}
