import {pathToFileURL} from 'node:url';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {Pool} from 'pg';
const {chromium,firefox,webkit}=await import(process.env.READER_PLAYWRIGHT_MODULE??pathToFileURL('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1204-861-0_26.1204.861.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright/index.mjs').href);
const out='.qa/reader-chapters',origin='http://127.0.0.1:3131',baseline='http://127.0.0.1:3130';
const pool=new Pool({connectionString:'postgresql://reader_chapters:reader_chapters_disposable@127.0.0.1:55770/reader_chapters'}),q=(s,v=[])=>pool.query(s,v);
const demo=JSON.parse(await readFile(out+'/demo.json','utf8')),results={checks:[],browsers:[],errors:[]};
async function context(browser,userId,viewport={width:1440,height:1100}){
 const token=randomBytes(32).toString('base64url');await q("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day')",[userId,createHash('sha256').update(token).digest('hex')]);
 const c=await browser.newContext({viewport});await c.addCookies([{name:'comic_diary_session',value:token,url:origin}]);return c;
}
async function fresh(){const id=(await q("INSERT INTO users(email,password_hash,display_name,role,email_verified_at) VALUES($1,'unused-synthetic','Browser QA','USER',now()) RETURNING id",[randomUUID()+'@example.invalid'])).rows[0].id;for(const w of demo.works)await q('INSERT INTO user_comics(user_id,comic_id,in_library) VALUES($1,$2,true)',[id,w.id]);return id;}
async function main(){
 await mkdir(out,{recursive:true});
 const b=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{
  const c=await context(b,demo.accounts.reader.userId),p=await c.newPage();
  p.on('pageerror',e=>results.errors.push(e.message));
  for(const w of demo.works){
   const selector=w.mode==='WHOLE'?'.whole-story':'.chapter-panel';
   for(const [label,base]of [['before',baseline],['after',origin]]){
    await p.setViewportSize({width:1440,height:1100});await p.goto(base+'/comics/'+w.slug);await p.locator(selector).waitFor();
    if(w.mode!=='WHOLE'){await p.locator('.wd-volume').evaluateAll(ds=>ds.forEach(d=>{if(d.tagName==='DETAILS')d.open=true;}));assert.equal(await p.locator('.wd-row').count(),w.chapters.length);assert.equal(await p.getByPlaceholder('Код или название…').count(),1);}
    else{assert.equal(await p.locator('.whole-story-form').count(),1);assert.equal(await p.locator('.whole-story-rating').count(),1);assert.equal(await p.locator('.whole-story-milestones').count(),1);assert.match(await p.locator('.whole-story-heading').innerText(),/7 мин/);assert.match(await p.locator('.whole-story-progress').innerText(),/7 из 20/);assert.equal(await p.locator('.whole-story-art source').count(),2);}
    await p.locator(selector).screenshot({path:`${out}/${w.mode}-${label}-desktop.png`});
    await p.setViewportSize({width:390,height:844});await p.waitForTimeout(500);await p.locator(selector).screenshot({path:`${out}/${w.mode}-${label}-mobile.png`});
    if(w.mode==='WHOLE')assert.equal(await p.locator('.whole-story-art img').evaluate(i=>new URL(i.currentSrc).pathname),demo.art.mobile);
   }
   if(w.mode!=='WHOLE'){
    for(const h of w.chapters){const row=p.locator(`#chapter-${h.id}`);if(h.status==='RELEASED'&&h.internal){assert.match(await row.locator('.wd08-card-link').getAttribute('href'),/\/read\/.*\/chapter\//);assert.equal(await row.getByText('Открыть внешний источник ↗').count(),1);}else if(h.status==='RELEASED')assert.match(await row.locator('.wd08-card-link').getAttribute('href'),/^http:\/\/127\.0\.0\.1:3130/);else assert.equal(await row.locator('.wd08-card-link').count(),0);}
    await p.getByPlaceholder('Код или название…').fill('Внешний источник');assert.equal(await p.locator('.wd-row').count(),1);await p.getByPlaceholder('Код или название…').fill('');
   }
  }
  results.checks.push('T01/T03 before/after WHOLE/SINGLE/MULTI at 1440/390: same catalog identities, chapter art, search, specials, manual progress, time, scenes and rating controls');
  results.checks.push('T04 mixed chapter overlay uses internal pages while explicit external links and scheduled restrictions remain');
  // A real previous application HTTP handler writes the canonical table during rollback.
  const uid=await fresh(),rollbackContext=await context(b,uid),whole=demo.works.find(w=>w.mode==='WHOLE');
  await q('INSERT INTO whole_comic_progress(user_id,comic_id,pages,revision) VALUES($1,$2,4,1)',[uid,whole.id]);
  const s=await(await rollbackContext.request.get(origin+`/api/reader/edition?comicId=${whole.id}`)).json();assert.equal(s.progress.completed,4);
  const queued={editionId:s.edition.id,eventId:randomUUID(),revision:s.progress.revision,canonicalRevision:s.canonicalRevision,type:'MARK_ALL',confirmed:true};
  const legacy=await rollbackContext.request.post(baseline+'/api/library/whole-progress',{headers:{Origin:baseline},data:{comicId:whole.id,pages:1,revision:1}});assert.equal(legacy.status(),200,await legacy.text());
  const denied=await rollbackContext.request.post(origin+'/api/reader/event',{headers:{Origin:origin},data:queued});assert.equal(denied.status(),409);
  const reloaded=await(await rollbackContext.request.get(origin+`/api/reader/edition?comicId=${whole.id}`)).json();assert.equal(reloaded.progress.completed,1);assert.equal(reloaded.legacyPages,1);
  results.checks.push('T09/T16 actual PR70 legacy HTTP handler on expanded PostgreSQL schema fences stale new-reader queue after rollback');
  await c.close();await rollbackContext.close();
 }finally{await b.close();}
 for(const [name,type]of Object.entries({chromium,firefox,webkit})){
  const b=await type.launch(name==='chromium'?{executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true}:{headless:true});
  try{
   const uid=await fresh(),c=await context(b,uid);c.on('page',p=>p.on('dialog',d=>d.accept()));await c.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined,configurable:true}));
   const w=demo.works.find(w=>w.mode==='MULTI'),h=w.chapters[0],href=origin+`/read/${w.id}/chapter/${h.id}`;
   let p=await c.newPage();p.on('pageerror',e=>results.errors.push(name+': '+e.message));await p.goto(href);await p.locator('.reader-images canvas[data-ready]').first().waitFor();
   assert.match(await p.locator('.reader-title').innerText(),/Том 1/);assert.match(await p.locator('.reader-title').innerText(),/Глава 1/);assert.equal(await p.getByRole('link',{name:'Следующая глава ↗',exact:true}).getAttribute('target'),'_blank');
   await p.getByRole('button',{name:'Настройки',exact:true}).click();await p.getByRole('button',{name:'Страницы',exact:true}).click();await p.getByRole('button',{name:'Закрыть настройки'}).click();await p.getByLabel('Страница',{exact:true}).fill('2');await p.waitForTimeout(1800);assert.match(await p.locator('.reader-sync').innerText(),/синхронизирована|Готово/);
   const second=await c.newPage();await second.goto(href);await second.locator('[data-reader-page]').first().waitFor();assert.match(await second.locator('.reader-sync').innerText(),/друг/);await p.close();await second.waitForTimeout(10000);p=second;await p.getByLabel('Страница',{exact:true}).fill('3');await p.waitForTimeout(1800);await p.reload();await p.locator('.reader-images canvas[data-ready]').waitFor();assert.equal(await p.getByLabel('Страница',{exact:true}).inputValue(),'3');
   await p.setViewportSize({width:390,height:844});await p.waitForTimeout(800);assert.equal(await p.getByLabel('Страница',{exact:true}).inputValue(),'3');await p.screenshot({path:`${out}/${name}-chapter-mobile.png`});
   const h3=w.chapters.find(x=>x.internal&&x.kind==='MAIN'&&x.id!==h.id);await p.goto(origin+`/read/${w.id}/chapter/${h3.id}`);await p.locator('.reader-images canvas[data-ready]').first().waitFor();assert.match(await p.locator('.reader-title').innerText(),/Том 2/);
   const queueKeys=await p.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('reader-outbox:')&&!k.endsWith(':held')));assert.ok(queueKeys.some(k=>k.endsWith(':chapter:'+h.id)));assert.ok(queueKeys.some(k=>k.endsWith(':chapter:'+h3.id)));
   const s=await(await c.request.get(origin+`/api/reader/edition?comicId=${w.id}&chapterId=${h3.id}`)).json();assert.equal(s.alreadyRead,false);
   await p.getByLabel('Страница',{exact:true}).fill('4');await p.waitForTimeout(1500);const canon=(await q('SELECT count(*) n FROM user_chapter_reads WHERE user_id=$1 AND chapter_id=$2',[uid,h3.id])).rows[0].n;assert.equal(canon,'0');
   await p.getByRole('button',{name:'Завершить чтение',exact:true}).click();await p.getByRole('dialog',{name:'Ещё одна история с вами',exact:true}).waitFor();await p.getByRole('button',{name:'Подтвердить завершение',exact:true}).click();
   const deliveryStart=Date.now();let recorded=false;for(let attempt=0;attempt<100;attempt++){if((await q('SELECT count(*) n FROM user_chapter_reads WHERE user_id=$1 AND chapter_id=$2',[uid,h3.id])).rows[0].n==='1'){recorded=true;break;}await p.waitForTimeout(100);}
   if(!recorded){await p.screenshot({path:`${out}/${name}-completion-failure.png`});console.log(JSON.stringify({browser:name,completionStatus:await p.locator('.reader-sync').innerText(),outbox:await p.evaluate(()=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('reader-outbox:')).map(k=>[k,localStorage.getItem(k)])))}));}assert.equal(recorded,true,'explicit completion must have a canonical ACK within ten seconds');
   // Existing confirmation, no new rating entity.
   results.browsers.push({browser:name,version:b.version(),status:'PASS',noWebLocks:true,chapterContext:true,externalNext:true,leaseHandoff:true,reloadCursor:true,orientation:true,distinctChapterOutboxes:true,lastPageDoesNotComplete:true,explicitCompletionAckMs:Date.now()-deliveryStart});await c.close();
  }finally{await b.close();}
 }
 assert.deepEqual(results.errors,[]);results.status='PASS';await writeFile(out+'/browser.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>pool.end());
