/** Paired maximum-settings observations. No production target or release authority. */
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const root=process.env.HOLIDAY_QA_ROOT;assert.match(root,/^\.qa\/holiday\/image-[a-f0-9-]{36}$/);
const f=JSON.parse(await readFile(root+'/fixture-private.json','utf8')),u=new URL(f.runtimeUrl);assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'15479');assert.equal(u.pathname,'/holiday_qa');assert.equal(u.username,'holiday_runtime');
const {chromium,firefox}=createRequire('/qa-browser/package.json')('playwright-core'),origin='http://127.0.0.1:3198',off='http://127.0.0.1:3199',results=[];
async function sample(page){await page.bringToFront();return page.evaluate(()=>new Promise((resolve,reject)=>{const raw=[];let last,id;const timer=setTimeout(()=>{cancelAnimationFrame(id);reject(Error('QA_FRAME_TIMEOUT'));},6000);function tick(t){if(last!==undefined)raw.push(t-last);last=t;if(raw.length<60)id=requestAnimationFrame(tick);else{clearTimeout(timer);const sorted=[...raw].sort((a,b)=>a-b);resolve({raw,p50:sorted[29],p95:sorted[56],p99:sorted[59],mean:raw.reduce((a,b)=>a+b)/raw.length});}}id=requestAnimationFrame(tick);}));}
for(const engine of ['chromium','firefox']){const browser=await(engine==='chromium'?chromium:firefox).launch({headless:true});try{for(const width of [390,1280])for(const theme of ['night','paper','tea']){
 const c=await browser.newContext({viewport:{width,height:900}}),errors=[];
 try{
 await c.addCookies([{name:'comic_diary_session',value:f.token,url:origin},{name:'comic-diary-theme',value:theme,url:origin}]);await c.route('**/*',r=>[origin,off].includes(new URL(r.request().url()).origin)?r.continue():r.abort());await c.addInitScript(()=>localStorage.setItem('dracoteka-holiday-settings-v2',JSON.stringify({snow:true,density:2,speed:2,garland:true,palette:'dragon',spacing:38,glow:14,size:13,paused:false})));
 const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',e=>{if(e.type()==='error')errors.push(e.text());});const r=await p.goto(origin+'/',{waitUntil:'networkidle'});assert.equal(r.status(),200);assert.equal(p.url(),origin+'/');assert.equal(await p.locator('.catalog-book').count(),12);await p.locator('.catalog-book').first().scrollIntoViewIfNeeded();assert.equal(await p.locator('.holiday-panel').count(),0);
 const cycles=[];
 for(let i=0;i<4;i++){const order=i%2?['off','on']:['on','off'],cycle={};for(const state of order){await p.evaluate(enabled=>{localStorage.setItem('dracoteka-holiday-settings-v2',JSON.stringify({snow:enabled,density:2,speed:2,garland:enabled,palette:'dragon',spacing:38,glow:14,size:13,paused:false}));window.dispatchEvent(new Event('storage'));},state==='on');await p.waitForFunction(enabled=>!!document.querySelector('.holiday-bulb')===enabled&&!!document.querySelector('.holiday-snow')===enabled,state==='on');cycle[state]=await sample(p);}cycles.push(cycle);}
 assert.deepEqual(errors,[]);results.push({engine,width,theme,cycles,overlays:await p.locator('.holiday-palette-overlay').count(),bulbs:await p.locator('.holiday-bulb').count()});
 }finally{await c.close();}
 }}finally{await browser.close();}}
assert.equal(results.length,12);for(const r of results){assert.equal(r.cycles.length,4);for(const c of r.cycles){assert.equal(c.on.raw.length,60);assert.equal(c.off.raw.length,60);}}
await writeFile(root+'/paired-performance.json',JSON.stringify({scope:'Isolated paired observations, not a production capacity claim or a new SLO',samplesPerStatePerScenario:240,results},null,2));console.log('PAIRED_FRAME_OBSERVATIONS_COMPLETE_12');
