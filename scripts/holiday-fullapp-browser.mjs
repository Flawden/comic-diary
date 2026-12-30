/** Read-only browser acceptance of the actual build, disposable local fixture only. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import pg from 'pg';
import {qaRoot,requireCatalogue} from './holiday-qa-target.mjs';
const root=qaRoot(process.env.HOLIDAY_QA_ROOT??'.qa/holiday/fullapp');
const fixture=JSON.parse(await readFile(root+'/fixture-private.json','utf8'));
const u=new URL(fixture.runtimeUrl);assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'15479');assert.equal(u.pathname,'/holiday_qa');assert.equal(u.username,'holiday_runtime');
const pool=new pg.Pool({connectionString:fixture.runtimeUrl});
const {chromium,firefox}=createRequire(resolve(process.env.WD_BROWSER_ROOT??'.qa/browser','package.json'))('playwright-core');
const origin='http://127.0.0.1:3198',off='http://127.0.0.1:3199';
const results=[];await mkdir(root+'/screenshots',{recursive:true});
try{
 const role=(await pool.query('SELECT rolsuper,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];assert.deepEqual(role,{rolsuper:false,rolcreatedb:false,rolcreaterole:false});
 const before=(await pool.query('SELECT (SELECT count(*)::int FROM users) users,(SELECT count(*)::int FROM comics) books,(SELECT count(*)::int FROM user_comics) library')).rows[0];
 for(const engine of ['chromium','firefox']){
  const browser=await(engine==='chromium'?chromium.launch({headless:true,...(process.platform==='win32'?{channel:'msedge'}:{})}):firefox.launch({headless:true,...(process.env.HOLIDAY_FIREFOX?{executablePath:process.env.HOLIDAY_FIREFOX}:{})}));
  try{
   for(const width of [390,1280]) for(const theme of ['night','paper','tea']){
    const c=await browser.newContext({viewport:{width,height:900}});const errors=[],external=[];
    await c.addCookies([{name:'comic_diary_session',value:fixture.token,url:origin},{name:'comic-diary-theme',value:theme,url:origin}]);
    await c.route('**/*',r=>{if(![origin,off].includes(new URL(r.request().url()).origin)){external.push(r.request().url());return r.abort();}return r.continue();});
    const p=await c.newPage();p.on('pageerror',e=>errors.push(String(e)));p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    for(const path of ['/','/library','/updates','/comics/'+fixture.slug,'/login']){
     const response=await p.goto(origin+path,{waitUntil:'networkidle'});assert.equal(response.status(),200,path);
     await p.getByRole('button',{name:'Выключить снег'}).waitFor();assert.equal(await p.locator('.holiday-snow').count(),1);
     assert.equal(await p.locator('[data-holiday-garland="true"]').count(),1);
     const covers=p.locator('.holiday-cover');
     for(let i=0;i<await covers.count();i++) assert.match(await covers.nth(i).evaluate(e=>getComputedStyle(e,'::after').backgroundImage),/holiday\/garland.png/);
     if(path==='/'){
      requireCatalogue(response.status(),p.url(),origin,(await p.locator('.catalog-book h3').allTextContents()).map(s=>s.trim()));
      assert.equal(await covers.count(),2);await p.locator('.holiday-cover img').first().waitFor();
      await p.waitForFunction(()=>[...document.querySelectorAll('.holiday-cover img')].every(e=>e.complete&&e.naturalWidth>0));
      const asset=await c.request.get(origin+'/holiday/garland.png');assert.equal(asset.status(),200);assert.match(asset.headers()['content-type'],/image\/png/);
      await p.screenshot({path:root+`/screenshots/${engine}-${width}-${theme}-catalog.png`,fullPage:true});
      await p.getByRole('button',{name:'Выключить снег'}).click();await p.reload({waitUntil:'networkidle'});
      await p.getByRole('button',{name:'Включить снег'}).waitFor();assert.equal(await p.locator('.holiday-snow').count(),0);
      await p.getByRole('button',{name:'Включить снег'}).click();
      await p.emulateMedia({reducedMotion:'reduce'});await p.waitForFunction(()=>document.querySelector('.holiday-snow').hidden);
      await p.emulateMedia({reducedMotion:'no-preference'});await p.waitForFunction(()=>!document.querySelector('.holiday-snow').hidden);
     }
    }
    await p.goto(origin+'/admin',{waitUntil:'networkidle'});assert.equal(await p.locator('.holiday-snow').count(),0);assert.equal(await p.locator('[data-holiday-garland="true"]').count(),0);
    const offResponse=await p.goto(off+'/',{waitUntil:'networkidle'});
    requireCatalogue(offResponse.status(),p.url(),off,(await p.locator('.catalog-book h3').allTextContents()).map(s=>s.trim()));
    assert.equal(await p.locator('.holiday-snow').count(),0);assert.equal(await p.locator('[data-holiday-garland="true"]').count(),0);
    await p.evaluate(()=>{Storage.prototype.setItem=function(){throw new DOMException('QA quota denied','QuotaExceededError');};});
    await p.goto(origin+'/',{waitUntil:'networkidle'});
    await p.evaluate(()=>{Storage.prototype.setItem=function(){throw new DOMException('QA quota denied','QuotaExceededError');};});
    await p.getByRole('button',{name:'Выключить снег'}).click();await p.getByRole('button',{name:'Включить снег'}).waitFor();
    assert.equal(await p.locator('.holiday-snow').count(),0);
    await p.getByRole('button',{name:'Включить снег'}).click();assert.equal(await p.locator('.holiday-snow').count(),1);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);results.push({engine,width,theme,status:'PASS',pages:5,adminEffectsOff:true,runtimeOffSameBuild:true});await c.close();
   }
   const guest=await browser.newContext();
   const gate=await guest.request.get(origin+'/',{maxRedirects:0});assert.equal(gate.status(),307);assert.match(gate.headers().location,/beta-wait/);
   // Non-API/non-media paths use the existing beta-wait redirect, not JSON403.
   const guestAsset=await guest.request.get(origin+'/holiday/garland.png',{maxRedirects:0});
   assert.equal(guestAsset.status(),307);assert.match(guestAsset.headers().location,/beta-wait/);
   assert.equal((await guest.request.get(origin+'/login')).status(),200);await guest.close();
  }finally{await browser.close();}
 }
 const after=(await pool.query('SELECT (SELECT count(*)::int FROM users) users,(SELECT count(*)::int FROM comics) books,(SELECT count(*)::int FROM user_comics) library')).rows[0];assert.deepEqual(after,before);
 const report={status:'PASS',scenarios:results.length,pageVisits:results.length*7,results,syntheticCounts:after,runtimeRole:role,noBusinessWrites:true,guestBetaGateUnchanged:true,sameBuildRuntimeOnOff:true};
 await writeFile(root+'/acceptance.json',JSON.stringify(report,null,2));console.log(JSON.stringify({status:'PASS',scenarios:results.length,pageVisits:report.pageVisits,syntheticCounts:after}));
}finally{await pool.end();}
