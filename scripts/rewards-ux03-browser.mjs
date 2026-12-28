/** UX03 regression: real production HTTPS handlers and disposable synthetic data. */
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import sharp from 'sharp';
const base='https://127.0.0.1:3315';
const f=JSON.parse(await fs.readFile('.qa/rewards-ux02/private.json','utf8'));
assert.equal(f.ux03Actors?.length,2,'Use the dedicated REWARDS_UX03 synthetic fixture');
const modulePath=process.env.COSMETICS_PLAYWRIGHT_MODULE;
assert.ok(modulePath,'Explicit Playwright module required');
const engines=await import(pathToFileURL(path.resolve(modulePath)).href);
const output=process.env.COSMETICS_BROWSER_OUTPUT??'.qa/ux03-evidence';
await fs.mkdir(output,{recursive:true});
const png=await fs.readFile('.qa/rewards-ux02/upload.png');
const bad=await sharp(png).resize(128,64).png().toBuffer();
await fs.writeFile('.qa/rewards-ux02/upload-not-square.png',bad);
const results=[],pageErrors=[];
async function centred(p,d,label){
 await d.waitFor();
 const box=await d.boundingBox(),v=await p.evaluate(()=>({w:innerWidth,h:innerHeight}));
 assert.ok(box&&Math.abs(box.x+box.width/2-v.w/2)<2,label+' horizontal centring');
 assert.ok(Math.abs(box.y+box.height/2-v.h/2)<2,label+' vertical centring');
 assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=v.w+1&&box.y+box.height<=v.h+1,label+' viewport bounds');
 assert.equal(await d.evaluate(x=>x.scrollWidth>x.clientWidth+1),false,label+' horizontal overflow');
 await d.evaluate(x=>{x.scrollTop=x.scrollHeight;});
 const button=d.locator('footer button:enabled').last();
 if(await button.count()){
  await button.scrollIntoViewIfNeeded();
  assert.equal(await button.evaluate(b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true,label+' reachable footer');
 }
 await d.evaluate(x=>{x.scrollTop=0;});
 results.push({case:label,status:'PASS',box,viewport:v});
}
async function close(p,d){
 const id=await d.getAttribute('aria-labelledby');
 const target=p.locator('dialog[aria-labelledby="'+id+'"]');
 await p.keyboard.press('Escape');
 const discard=target.getByRole('button',{name:'Закрыть без сохранения',exact:true});
 if(await discard.count())await discard.click();
 await target.waitFor({state:'detached'});
}
async function shot(p,label){await p.screenshot({path:path.join(output,label+'.png')});}
try{
 for(const [index,engine]of ['chromium','firefox'].entries()){
  const browser=await engines[engine].launch({headless:true,...(engine==='firefox'?(process.env.FIREFOX_BIN?{executablePath:process.env.FIREFOX_BIN}:{}):process.platform==='win32'?{channel:'msedge'}:{executablePath:process.env.CHROME_BIN??'/usr/bin/google-chrome',args:['--no-sandbox']})});
  try{
   for(const design of ['classic','next'])for(const theme of ['tea','paper','night'])for(const width of [390,1440]){
    // Certificate exception is restricted to this disposable localhost context.
    const c=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?640:1000}});
    try{
     await c.addCookies([{name:'comic_diary_session',value:f.ux03Actors[index].token,url:base},{name:'dracoteka-design',value:design,url:base},{name:'comic-diary-theme',value:theme,url:base},{name:'dracoteka-next-theme',value:theme,url:base}]);
     await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
     const p=await c.newPage();p.on('pageerror',e=>pageErrors.push(e.message));
     await p.goto(base+'/admin/frames',{waitUntil:'networkidle'});
     const add=p.getByRole('button',{name:'＋ Добавить рамку',exact:true});
     await add.click();let d=p.getByRole('dialog');
     const label=engine+'-'+design+'-'+theme+'-'+width;
     await centred(p,d,label+'-create');await shot(p,label+'-create');
     if(design==='classic'&&theme==='tea'&&width===1440){
      await d.getByLabel('Название',{exact:true}).fill('Сохранённое название');
      await d.getByLabel('Публичное описание',{exact:true}).fill('Сохранённое описание');
      await d.getByLabel('Внутреннее примечание',{exact:true}).fill('Сохранённое примечание');
      for(const [buffer,reason,text]of [[bad,'not_square',/квадратным/],[await sharp(png).flatten({background:'#ffffff'}).png().toBuffer(),'no_transparency',/прозрачный фон/],[Buffer.from('corrupt'),'unreadable_image',/прочитать изображение/]]){
       const response=p.waitForResponse(r=>r.url().includes('/api/admin/cosmetics/media?kind=FRAME')&&r.request().method()==='POST');
       await d.getByLabel('Изображение рамки',{exact:true}).setInputFiles({name:'invalid.png',mimeType:'image/png',buffer});
       const r=await response;assert.equal(r.status(),400);assert.deepEqual(await r.json(),{error:'invalid_image',reason});
       const error=d.locator('.reward-editor-art .reward-upload-error');await error.waitFor();assert.match(await error.innerText(),text);
       assert.ok(!(await error.innerText()).includes('invalid_image'));assert.equal(await d.locator('form > [role=alert]').count(),0);
       assert.equal(await d.getByLabel('Изображение рамки',{exact:true}).getAttribute('aria-describedby'),await error.getAttribute('id'));
       assert.equal(await d.getByLabel('Название',{exact:true}).inputValue(),'Сохранённое название');
       assert.equal(await d.getByLabel('Публичное описание',{exact:true}).inputValue(),'Сохранённое описание');
       assert.equal(await d.getByLabel('Внутреннее примечание',{exact:true}).inputValue(),'Сохранённое примечание');
      }
      await shot(p,engine+'-inline-upload-error');
      const response=p.waitForResponse(r=>r.url().includes('/api/admin/cosmetics/media?kind=FRAME')&&r.request().method()==='POST');
      await d.getByLabel('Изображение рамки',{exact:true}).setInputFiles({name:'valid.png',mimeType:'image/png',buffer:png});
      const uploadedResponse=await response;assert.equal(uploadedResponse.status(),200);const uploaded=await uploadedResponse.json();await d.locator('.reward-upload-error').waitFor({state:'detached'});
      await p.waitForFunction(()=>document.querySelector('.reward-upload-label input')?.getAttribute('aria-invalid')==='false');
      assert.equal(await d.getByLabel('Название',{exact:true}).inputValue(),'Сохранённое название');
      assert.equal(await d.getByLabel('Публичное описание',{exact:true}).inputValue(),'Сохранённое описание');
      assert.equal(await d.getByLabel('Внутреннее примечание',{exact:true}).inputValue(),'Сохранённое примечание');
      const rejectedReplacement=p.waitForResponse(r=>r.url().includes('/api/admin/cosmetics/media?kind=FRAME')&&r.request().method()==='POST');
      await d.getByLabel('Изображение рамки',{exact:true}).setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:bad});assert.equal((await rejectedReplacement).status(),400);await d.locator('.reward-upload-error').waitFor();
      assert.equal(await d.locator('img[src="'+uploaded.url+'"]').count(),1,'Rejected replacement keeps the last valid preview');
      assert.equal(await d.getByLabel('Название',{exact:true}).inputValue(),'Сохранённое название');
      results.push({case:engine+'-upload-reasons-preserved-form-and-success-reset',status:'PASS'});
     }
     await close(p,d);
     assert.equal(await add.evaluate(b=>document.activeElement===b),true,'Focus returns to the opener');
     if(theme==='tea'&&width===1440){
      const card=p.locator('.reward-grid article').filter({has:p.locator('a[href="/admin/frames/'+f.frames[0]+'"]')});
      for(const action of ['Редактировать','Выдать пользователям','Связать с достижениями','Доступно всем','Архивировать']){
       await card.locator('summary').click();await card.getByRole('button',{name:action,exact:true}).click();d=p.getByRole('dialog');await centred(p,d,label+'-'+action);await shot(p,label+'-'+action);await close(p,d);
      }
      const current=await (await c.request.get(base+'/api/admin/cosmetics/frames?id='+f.frames[0])).json();
      const edit=await c.request.post(base+'/api/admin/cosmetics/frames',{headers:{Origin:base},data:{action:'edit-design',id:current.id,revision:current.revision,title:current.title+' · UX03',description:current.description,mediaId:current.media_id,reason:'Проверка вложенного окна',confirmed:true}});assert.equal(edit.status(),200);
      await p.reload({waitUntil:'networkidle'});await card.locator('summary').click();await card.getByRole('button',{name:'Редактировать',exact:true}).click();d=p.getByRole('dialog');await d.locator('.reward-version-history summary').click();await d.locator('.reward-version-history button:enabled').first().click();
      assert.equal(await p.getByRole('dialog').count(),2);const nested=p.getByRole('dialog').last();await centred(p,nested,label+'-nested-rollback');await shot(p,label+'-nested-rollback');await close(p,nested);assert.equal(await p.getByRole('dialog').count(),1);await close(p,d);
      await p.goto(base+'/account/frames',{waitUntil:'networkidle'});await p.getByRole('button',{name:'Примерить',exact:true}).first().click();d=p.getByRole('dialog');await centred(p,d,label+'-preview');await close(p,d);
     }
    }finally{await c.close();}
   }
  }finally{await browser.close();}
 }
 assert.deepEqual(pageErrors,[]);
 console.log('REWARDS_UX03_BROWSER_PASS cases='+results.length);
}finally{await fs.writeFile(path.join(output,'ux03-results.json'),JSON.stringify({results,pageErrors},null,2));}
