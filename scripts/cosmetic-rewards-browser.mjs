/** REWARDS-UX-02: real production HTTPS handlers; only synthetic local fixtures. */
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const base='https://127.0.0.1:3315',f=JSON.parse(await fs.readFile('.qa/rewards-ux02/private.json','utf8'));
const modulePath=process.env.COSMETICS_PLAYWRIGHT_MODULE;
if(!modulePath)throw Error('Explicit Playwright module required');
const {chromium}=await import(pathToFileURL(path.resolve(modulePath)).href);
const output=process.env.COSMETICS_BROWSER_OUTPUT??'.qa/rewards-ux02/screenshots';await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch(process.platform==='win32'?{channel:'msedge',headless:true}:{executablePath:process.env.CHROME_BIN??'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
const results=[],errors=[];
async function context(actor=0,design='classic',theme='tea',width=1440){
 // The certificate exception is scoped to this fixed, disposable loopback browser context.
 const c=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:1000}});
 await c.addCookies([{name:'comic_diary_session',value:f.actors[actor].token,url:base},{name:'dracoteka-design',value:design,url:base},{name:'comic-diary-theme',value:theme,url:base},{name:'dracoteka-next-theme',value:theme,url:base}]);
 await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==base&&u.protocol!=='data:'){errors.push('External browser request '+u.origin);return r.abort();}return r.continue();});
 return c;
}
const card=(p,title)=>p.locator('.reward-grid article').filter({has:p.getByRole('heading',{name:title,exact:true})});
async function menu(p,title,action){const c=card(p,title);await c.locator('summary').click();await c.getByRole('button',{name:action,exact:true}).click();await p.getByRole('dialog').waitFor();return p.getByRole('dialog');}
async function shot(p,label){
 await p.locator('.user-avatar-frame,.user-avatar-face img').evaluateAll(async imgs=>{for(const i of imgs)i.loading='eager';await Promise.all(imgs.map(i=>i.decode()));});
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,label+' overflow');
 assert.equal(await p.getByRole('dialog').evaluateAll(ds=>ds.some(d=>d.scrollWidth>d.clientWidth+1)),false,label+' dialog overflow');
 await p.screenshot({path:path.join(output,label+'.png'),fullPage:await p.locator('dialog[open]').count()===0,animations:'disabled'});results.push({case:label,status:'PASS',screenshot:label+'.png'});
 const dialog=p.locator('dialog[open]').last();
 if(await dialog.count()&&await dialog.evaluate(d=>d.scrollHeight>d.clientHeight+1)){
  await dialog.evaluate(d=>{d.scrollTop=d.scrollHeight;});
  await p.screenshot({path:path.join(output,label+'-footer.png'),fullPage:false,animations:'disabled'});
  results.push({case:label+'-footer',status:'PASS',screenshot:label+'-footer.png'});
  await dialog.evaluate(d=>{d.scrollTop=0;});
 }
 await fs.writeFile(path.join(output,'results.json'),JSON.stringify({results,errors},null,2));
}
async function post(c,url,data){return c.request.post(base+url,{headers:{Origin:base},data});}
try{
 const c=await context(),p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base+'/admin/frames');await p.getByRole('heading',{name:'Рамки аватаров',exact:true}).waitFor();
 await p.getByRole('button',{name:'＋ Добавить рамку',exact:true}).click();let d=p.getByRole('dialog');
 await d.getByLabel('Название',{exact:true}).fill('QA · Загрузка через интерфейс');
 await d.getByLabel('Публичное описание',{exact:true}).fill('Проверка реального создания и загрузки');
 await d.getByLabel('Внутреннее примечание').fill('PRIVATE_UI_NOTE');
 await d.locator('input[type=file]').setInputFiles('.qa/rewards-ux02/upload.png');
 await d.getByRole('button',{name:'Сохранить черновик',exact:true}).click();await p.getByRole('status').waitFor();
 d=await menu(p,'QA · Загрузка через интерфейс','Редактировать');
 assert.equal(await d.getByLabel('Внутреннее примечание').inputValue(),'PRIVATE_UI_NOTE');
 await d.getByRole('button',{name:'Сохранить и опубликовать',exact:true}).click();await p.getByRole('status').waitFor();
 assert.equal(await card(p,'QA · Загрузка через интерфейс').getByText('Опубликована',{exact:true}).count(),1);
 results.push({case:'upload-draft-edit-publish',status:'PASS'});
 d=await menu(p,'QA · Рамка 1','Выдать пользователям');
 const list=d.locator('.reward-picker-list');await list.locator('.reward-picker-row').nth(1).waitFor();
 const first=list.locator('.reward-picker-row').nth(1);const selectedName=await first.locator('strong').innerText();await first.locator('input').check();
 const nav=d.getByRole('navigation',{name:'Страницы пользователей'});await nav.getByRole('button',{name:'Далее',exact:true}).click();await nav.getByText('2 / 2',{exact:true}).waitFor();
 await list.locator('.reward-picker-row').first().locator('input').check();
 await d.getByLabel('Поиск пользователей',{exact:true}).fill('Читатель QA');
 await list.getByText('Читатель QA',{exact:true}).waitFor();assert.equal(await d.getByRole('region',{name:'Выбранные пользователи'}).getByText(selectedName,{exact:true}).count(),1);
 await list.locator('input').check();await d.getByLabel('Причина действия',{exact:true}).fill('Браузерная массовая выдача');
 await d.getByRole('button',{name:'Выдать выбранным',exact:true}).click();await p.getByRole('status').waitFor();
 results.push({case:'paginated-multiselect-persists-search-grant',status:'PASS'});
 d=await menu(p,'QA · Рамка 4','Связать с достижениями');
 await d.getByLabel('Поиск достижений',{exact:true}).fill('QA · Достижение 01');await d.locator('.reward-picker-row').getByText('QA · Достижение 01',{exact:true}).waitFor();await d.getByRole('checkbox',{name:/^QA · Достижение 01 /}).check();
 await d.getByRole('button',{name:'Сохранить связи',exact:true}).click();await p.getByRole('status').waitFor();
 const detail=await (await c.request.get(base+'/api/admin/cosmetics/frames?id='+f.frames[3])).json();assert.equal(detail.owners,1);
 d=await menu(p,'QA · Рамка 4','Доступно всем');await d.getByRole('switch').check();await d.getByRole('button',{name:'Сохранить доступность',exact:true}).click();await p.getByRole('status').waitFor();
 await card(p,'QA · Рамка 4').locator('summary').click();assert.equal(await card(p,'QA · Рамка 4').getByRole('button',{name:'Связать с достижениями',exact:true}).isDisabled(),true);
 await card(p,'QA · Рамка 4').getByRole('button',{name:'Редактировать',exact:true}).click();d=p.getByRole('dialog');

 assert.equal(await d.getByLabel('Поиск достижений',{exact:true}).isDisabled(),true);
 await d.getByRole('switch').uncheck();assert.equal(await d.getByLabel('Поиск достижений',{exact:true}).isDisabled(),false);
 await d.getByRole('button',{name:'Сохранить',exact:true}).click();await p.getByRole('status').waitFor();
 const after=await (await c.request.get(base+'/api/admin/cosmetics/frames?id='+f.frames[3])).json();assert.deepEqual(after.rewards,detail.rewards);assert.ok(after.owners>=detail.owners);
 results.push({case:'retroactive-links-global-retains-links-rights',status:'PASS'});await c.close();
 const uc=await context(1),up=await uc.newPage();await up.goto(base+'/account/frames');await up.getByRole('heading',{name:'Коллекция рамок',exact:true}).waitFor();
 const response=await uc.request.get(base+'/api/account/frames');const publicBody=await response.json();assert.ok(!JSON.stringify(publicBody).includes('PRIVATE_'));assert.ok(publicBody.frames.every(x=>!Object.hasOwn(x,'admin_note')));
 await card(up,'QA · Рамка 1').getByRole('button',{name:'Примерить',exact:true}).click();assert.equal(await up.getByRole('dialog').count(),1);
 await up.getByRole('dialog').getByRole('button',{name:'Закрыть примерку',exact:true}).click();assert.equal(await card(up,'QA · Рамка 1').getByRole('button',{name:'Установить',exact:true}).count(),1);
 await card(up,'QA · Рамка 1').getByRole('button',{name:'Установить',exact:true}).click();await up.getByRole('status').waitFor();await up.reload();await card(up,'QA · Рамка 1').getByRole('button',{name:'Установлена',exact:true}).waitFor();
 await up.getByRole('button',{name:'Не полученные',exact:true}).click();await up.locator('.reward-grid[aria-busy=false]').waitFor();assert.equal(await up.locator('.reward-grid').getByText('✓ Получена',{exact:true}).count(),0);
 const self=await post(uc,'/api/admin/cosmetics/frames',{action:'grant',id:f.frames[4],userIds:[f.actors[1].id],requestId:crypto.randomUUID(),reason:'forbidden'});assert.equal(self.status(),403);
 assert.equal((await post(uc,'/api/account/frames',{action:'select',frameId:null,revision:0,userId:1})).status(),400);
 assert.equal((await uc.request.post(base+'/api/account/frames',{headers:{Origin:'https://foreign.example.invalid'},data:{action:'select',frameId:null,revision:0}})).status(),403);
 results.push({case:'preview-equip-reload-tabs-private-notes-and-security',status:'PASS'});await uc.close();

 const dc=await context(),dp=await dc.newPage(),wearer=await context(1);
 dp.on('pageerror',e=>errors.push(e.message));await dp.goto(base+'/admin/frames');
 const designBefore=await (await dc.request.get(base+'/api/admin/cosmetics/frames?id='+f.frames[0])).json();
 const wearerBefore=await (await wearer.request.get(base+'/api/account/frames')).json();
 let editor=await menu(dp,'QA · Рамка 1','Редактировать');
 await editor.getByLabel('Название',{exact:true}).fill('QA · Изменённая рамка');await editor.getByLabel('Публичное описание',{exact:true}).fill('Описание после редактирования опубликованной рамки');
 await editor.locator('input[type=file]').setInputFiles('.qa/rewards-ux02/upload-replacement.png');
 await editor.locator('.reward-design-comparison').waitFor();assert.equal(await editor.locator('.reward-version-history button:not(:disabled)').count(),0,'rollback cannot discard unsaved editor changes');assert.equal(await editor.getByRole('button',{name:'Сохранить',exact:true}).isDisabled(),true);
 await editor.getByLabel('Причина изменения',{exact:true}).fill('Браузерная приёмка версии');await editor.getByRole('checkbox',{name:'Подтверждаю изменение оформления для текущих владельцев'}).check();
 await shot(dp,'published-edit-classic-tea-1440');await editor.getByRole('button',{name:'Сохранить',exact:true}).click();await dp.getByRole('status').waitFor();
 const designAfter=await (await dc.request.get(base+'/api/admin/cosmetics/frames?id='+f.frames[0])).json();assert.equal(designAfter.id,designBefore.id);assert.equal(designAfter.owners,designBefore.owners);assert.notEqual(designAfter.media_id,designBefore.media_id);assert.deepEqual(designAfter.rewards,designBefore.rewards);
 const wearerAfter=await (await wearer.request.get(base+'/api/account/frames')).json();assert.equal(wearerAfter.appearance.frameUrl,designAfter.image_url);assert.deepEqual(wearerAfter.sources,wearerBefore.sources);assert.equal(wearerAfter.frames.find(x=>x.id===f.frames[0]).selected,true);
 editor=await menu(dp,'QA · Изменённая рамка','Редактировать');await editor.locator('.reward-version-history summary').click();
 const restoreButton=editor.getByRole('button',{name:'Откатить к версии '+designBefore.revision,exact:true});await restoreButton.waitFor();await restoreButton.click();
 let rollback=dp.getByRole('dialog',{name:'Откат оформления · версия '+designBefore.revision,exact:true});
 await rollback.getByLabel('Причина отката',{exact:true}).fill('Явный браузерный откат');await rollback.getByRole('checkbox',{name:'Подтверждаю откат оформления для текущих владельцев'}).check();
 await rollback.getByRole('button',{name:'Подтвердить откат',exact:true}).click();await dp.getByRole('status').waitFor();
 const restored=await (await dc.request.get(base+'/api/admin/cosmetics/frames?id='+f.frames[0])).json();assert.equal(restored.media_id,designBefore.media_id);assert.equal(restored.title,designBefore.title);assert.equal(restored.owners,designBefore.owners);
 const wearerRestored=await (await wearer.request.get(base+'/api/account/frames')).json();assert.deepEqual(wearerRestored.sources,wearerBefore.sources);assert.equal(wearerRestored.appearance.frameUrl,designBefore.image_url);
 results.push({case:'published-design-edit-confirm-refresh-and-explicit-rollback',status:'PASS'});await dc.close();await wearer.close();
 const anon=await browser.newContext({ignoreHTTPSErrors:true});assert.equal((await anon.request.get(base+'/api/account/frames')).status(),401);await anon.close();
 for(const design of ['classic','next'])for(const theme of ['tea','paper','night'])for(const width of [390,1440])for(const actor of [0,1]){
  const ctx=await context(actor,design,theme,width),page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=500)errors.push('HTTP '+r.status()+' '+new URL(r.url()).pathname);});
  await page.goto(base+(actor===0?'/admin/frames':'/account/frames'),{waitUntil:'networkidle'});await page.locator('.reward-grid article').first().waitFor();
  assert.equal(await page.locator('html').getAttribute('data-design'),design);assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
  assert.equal(await page.getByRole('navigation',{name:actor===0?'Страницы каталога рамок':'Страницы коллекции',exact:true}).count(),0,'one-page pagination is hidden');
  if(actor===1&&width===390){const button=page.locator('.reward-grid article').last().getByRole('button',{name:'Примерить',exact:true});await button.scrollIntoViewIfNeeded();assert.equal(await button.evaluate(b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true,'last collection action is reachable above fixed navigation');await page.evaluate(()=>scrollTo(0,0));}
  const suffix=design+'-'+theme+'-'+width;await shot(page,(actor===0?'admin-':'collection-')+suffix);
  if(theme==='tea'){
   if(actor===0){
    for(const [action,label]of [['Редактировать','editor'],['Выдать пользователям','users'],['Связать с достижениями','achievements']]){
     await menu(page,'QA · Рамка 1',action);if(label!=='editor')await page.getByRole('dialog').locator('.reward-picker-row').first().waitFor();
     await page.keyboard.press('Tab');assert.equal(await page.getByRole('dialog').evaluate(d=>d.contains(document.activeElement)),true,'keyboard focus stays inside dialog');await shot(page,label+'-'+suffix);await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});
     assert.equal(await page.locator('summary:focus').count(),1,'focus restored to card menu');
    }
    await page.getByRole('button',{name:'＋ Добавить рамку',exact:true}).click();await shot(page,'create-'+suffix);await page.keyboard.press('Escape');
    let edit=await menu(page,'QA · Рамка 1','Редактировать');await edit.getByLabel('Название',{exact:true}).fill('QA · Предпросмотр изменения');await edit.getByLabel('Причина изменения',{exact:true}).fill('Только визуальный предпросмотр');await shot(page,'design-review-'+suffix);await edit.getByRole('button',{name:'Отмена',exact:true}).click();
    edit=await menu(page,'QA · Рамка 1','Редактировать');await edit.locator('.reward-version-history summary').click();await edit.locator('.reward-version-row').first().waitFor();await shot(page,'design-history-'+suffix);
    await edit.locator('.reward-version-row').filter({hasText:'Браузерная приёмка версии'}).getByRole('button').click();
    const rb=page.locator('dialog[open]').last();await rb.getByLabel('Причина отката',{exact:true}).fill('Только визуальный предпросмотр отката');await shot(page,'design-rollback-'+suffix);await rb.getByRole('button',{name:'Отмена отката',exact:true}).click();await page.keyboard.press('Escape');

   }else{await card(page,'QA · Рамка 1').getByRole('button',{name:'Примерить',exact:true}).click();await shot(page,'preview-'+suffix);await page.keyboard.press('Escape');}
  }
  await ctx.close();
 }
 assert.deepEqual(errors,[]);console.log('PASS REWARDS_UX02: real modal operations, security, pagination, 24 layouts and responsive modal screenshots');
}finally{await fs.writeFile(path.join(output,'results.json'),JSON.stringify({results,errors},null,2));await browser.close();}
