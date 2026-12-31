/** Actual production catalogue code, synthetic local data only. No live services. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import pg from 'pg';
import {qaRoot} from './holiday-qa-target.mjs';
const palettes=[{"id": "classic", "name": "Уютное Рождество", "colors": ["#ffdf9d", "#e98672", "#90dcad", "#ffd28a", "#a4c7ef", "#ffe5b0"]}, {"id": "traditional", "name": "Классический Новый год", "colors": ["#f4544d", "#f5d55b", "#58d9a2", "#6ea9fa"]}, {"id": "gold", "name": "Тёплое золото", "colors": ["#ffe9ae", "#ffd382", "#fff3c7"]}, {"id": "redgreen", "name": "Еловая сказка", "colors": ["#f45c52", "#70dba1", "#ffba75", "#f45c52", "#70dba1"]}, {"id": "redgold", "name": "Рубин и золото", "colors": ["#ee6d60", "#ffd37b", "#fff0b8"]}, {"id": "winter", "name": "Ледяная ночь", "colors": ["#d5f7ff", "#78caff", "#c8a1ff", "#9bffe1"]}, {"id": "aurora", "name": "Полярное сияние", "colors": ["#63e9d0", "#8ca8ff", "#b790ff", "#72defc"]}, {"id": "purple", "name": "Фиолетовый вечер", "colors": ["#ce9dff", "#a58bfa", "#e5cbff", "#ffd591"]}, {"id": "candy", "name": "Сахарная трость", "colors": ["#ff7895", "#ff5c67", "#fff2dd", "#ff9db4"]}, {"id": "warm", "name": "Мандариновый чай", "colors": ["#ffd48c", "#ea8a75", "#fde4aa", "#80cfa0"]}, {"id": "rainbow", "name": "Радуга", "colors": ["#ff7f86", "#ffd580", "#f5f3a2", "#82e4b0", "#80c9ff", "#bfa1ff"]}, {"id": "dragon", "name": "Белый Дракон", "colors": ["#f5fdff", "#dce8f8", "#a5d7ff", "#ffe3a8"]}];
const root=qaRoot(process.env.HOLIDAY_QA_ROOT),f=JSON.parse(await readFile(root+'/fixture-private.json','utf8')),u=new URL(f.runtimeUrl);
assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'15479');assert.equal(u.pathname,'/holiday_qa');assert.equal(u.username,'holiday_runtime');
const pool=new pg.Pool({connectionString:f.runtimeUrl}),{chromium,firefox}=createRequire(resolve(process.env.WD_BROWSER_ROOT??'.qa/browser','package.json'))('playwright-core');
const origin='http://127.0.0.1:3198',off='http://127.0.0.1:3199',results=[];let pageVisits=0;
await mkdir(root+'/screenshots',{recursive:true});
function catalogue(status,url,titles,base=origin){assert.equal(status,200);assert.equal(url,base+'/');assert.equal(titles.length,12);assert.ok(titles.includes('Зимняя тестовая история'));assert.ok(titles.includes('История без обложки'));}
const sampleFrames=page=>page.evaluate(()=>new Promise(resolve=>{const values=[];let last;function frame(t){if(last!==undefined)values.push(t-last);last=t;if(values.length<60)requestAnimationFrame(frame);else{values.sort((a,b)=>a-b);resolve({samples:values.length,p95:values[Math.ceil(values.length*.95)-1],max:values.at(-1),mean:values.reduce((a,b)=>a+b)/values.length});}}requestAnimationFrame(frame);}));
const counts=async()=> (await pool.query('SELECT (SELECT count(*)::int FROM users) users,(SELECT count(*)::int FROM comics) books,(SELECT count(*)::int FROM user_comics) library')).rows[0];
try{
 const role=(await pool.query('SELECT rolsuper,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];assert.deepEqual(role,{rolsuper:false,rolcreatedb:false,rolcreaterole:false});const before=await counts();
 for(const engine of ['chromium','firefox']){const b=await(engine==='chromium'?chromium.launch({headless:true,...(process.platform==='win32'?{channel:'msedge'}:{})}):firefox.launch({headless:true,...(process.env.HOLIDAY_FIREFOX?{executablePath:process.env.HOLIDAY_FIREFOX}:{})}));
 try{for(const width of [390,1280])for(const theme of ['night','paper','tea']){
  const c=await b.newContext({viewport:{width,height:900}}),errors=[],external=[];
  try{
   await c.addCookies([{name:'comic_diary_session',value:f.token,url:origin},{name:'comic-diary-theme',value:theme,url:origin}]);
   await c.route('**/*',r=>{if(![origin,off].includes(new URL(r.request().url()).origin)){external.push(r.request().url());return r.abort();}return r.continue();});
   await c.addInitScript(()=>{
    const raf=window.requestAnimationFrame.bind(window),cancel=window.cancelAnimationFrame.bind(window),pending=new Set();window.__holidayQa={pending};
    window.requestAnimationFrame=cb=>{let id;id=raf(t=>{pending.delete(id);cb(t);});pending.add(id);return id;};window.cancelAnimationFrame=id=>{pending.delete(id);cancel(id);};
   });
   const p=await c.newPage();p.setDefaultTimeout(15000);p.setDefaultNavigationTimeout(30000);p.on('pageerror',e=>errors.push(e.message));p.on('console',e=>{if(e.type()==='error')errors.push(e.text());});
   const visit=async url=>{pageVisits++;return p.goto(url,{waitUntil:'networkidle'});},reload=async()=>{pageVisits++;await p.reload({waitUntil:'networkidle'});};
   const response=await visit(origin+'/');catalogue(response.status(),p.url(),await p.locator('.catalog-book h3').allTextContents());
   await p.locator('.catalog-book').first().scrollIntoViewIfNeeded();
   const button=p.getByRole('button',{name:/Праздничное оформление/}),dialog=p.getByRole('dialog',{name:'❄ Праздничное оформление'});
   await button.click();await dialog.waitFor();assert.equal(await dialog.getByRole('radio').count(),12);
   assert.equal(await dialog.getByText('Оригинальная гирлянда',{exact:true}).count(),0);
   assert.equal(await dialog.getByRole('slider',{name:'Свечение',exact:true}).isEnabled(),true);
   const frame=await p.locator('.catalog-grid > .holiday-frame').first().evaluate(e=>{const overlay=e.querySelector('.holiday-palette-overlay'),card=e.getBoundingClientRect(),cover=e.querySelector('img')?.getBoundingClientRect();return {direct:overlay?.parentElement===e,height:card.height,cover:cover?.height??0,overlay:overlay?.getBoundingClientRect().height??0};});
   assert.ok(frame.direct&&frame.height>frame.cover&&frame.overlay>frame.height);
   assert.equal(await p.locator('.catalog-book .holiday-palette-overlay').count(),0);
   const severus=dialog.getByRole('button',{name:'Северус: переключить чёрный снег',exact:true});
   assert.equal(await severus.evaluate(e=>getComputedStyle(e).color),'rgba(0, 0, 0, 0)');
   await severus.click();assert.equal(await severus.getAttribute('aria-pressed'),'true');
   await severus.click();assert.equal(await severus.getAttribute('aria-pressed'),'false');

   const bounds=await dialog.boundingBox(),triggerBounds=await button.boundingBox();assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width+1&&bounds.y+bounds.height<=triggerBounds.y-7);assert.ok(triggerBounds.y+triggerBounds.height<=900-(width<768?76:12)+1);assert.equal(await dialog.evaluate(e=>e.scrollWidth>e.clientWidth+1),false);
   await p.keyboard.press('Escape');assert.equal(await dialog.count(),0);assert.equal(await button.evaluate(e=>e===document.activeElement),true);
   await button.click();await p.mouse.click(2,2);assert.equal(await dialog.count(),0);await button.click();await button.click();assert.equal(await dialog.count(),0);await button.click();
   for(const palette of palettes){await dialog.getByRole('radio',{name:palette.name,exact:true}).check();await p.waitForFunction(color=>document.querySelector('.holiday-bulb')?.style.getPropertyValue('--holiday-color')===color,palette.colors[0]);assert.equal(await p.locator('.holiday-bulb').count()<=384,true);assert.equal(await p.locator('.holiday-palette-overlay').count()<=12,true);}
   for(const [name,min,max]of [['Густота снега',.25,2],['Скорость падения',.5,2],['Расстояние между лампами',38,90],['Свечение',2,14],['Размер ламп',5,13]]){const slider=dialog.getByRole('slider',{name,exact:true});await slider.focus();await slider.press('Home');assert.equal(Number(await slider.inputValue()),min);await slider.press('End');assert.equal(Number(await slider.inputValue()),max);}
   const stored=await p.evaluate(()=>JSON.parse(localStorage.getItem('dracoteka-holiday-settings-v2')));assert.equal(stored.density,2);assert.equal(stored.speed,2);assert.equal(stored.spacing,90);assert.equal(stored.glow,14);assert.equal(stored.size,13);assert.equal(stored.palette,'dragon');
   // The halo is baked once into the existing wire bitmap, not an animated blur.
   // Exercise actual pixels at both ends, rather than only testing the slider value.
   const haloPixels=()=>p.locator('.holiday-wire').first().evaluate(canvas=>{const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let count=0;for(let i=3;i<data.length;i+=4)if(data[i])count++;return count;});
   const glow=dialog.getByRole('slider',{name:'Свечение',exact:true});await glow.press('Home');await p.waitForFunction(()=>document.querySelector('.holiday-palette-overlay')?.style.getPropertyValue('--holiday-glow')==='2px');const smallHalo=await haloPixels();await glow.press('End');await p.waitForFunction(()=>document.querySelector('.holiday-palette-overlay')?.style.getPropertyValue('--holiday-glow')==='14px');assert.ok(await haloPixels()>smallHalo,'larger glow must increase the rendered halo');
   await dialog.getByRole('slider',{name:'Расстояние между лампами',exact:true}).press('Home');
   const performanceOn=await sampleFrames(p);
   await dialog.getByRole('button',{name:'Пауза анимации огоньков',exact:true}).click();await p.waitForFunction(()=>[...document.querySelectorAll('.holiday-bulb')].every(e=>getComputedStyle(e).animationPlayState==='paused'));await dialog.getByRole('button',{name:'Возобновить анимацию огоньков',exact:true}).click();
   await dialog.screenshot({path:root+`/screenshots/${engine}-${width}-${theme}-panel.png`});await p.keyboard.press('Escape');await reload();await button.waitFor();await p.locator('.catalog-book').first().scrollIntoViewIfNeeded();await p.waitForFunction(()=>document.querySelector('.holiday-frame .holiday-bulb'));assert.equal(await p.locator('.holiday-snow').count(),1);
   // Hidden tab and reduced motion stop RAF and CSS animation without losing preferences.
   await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});await p.waitForFunction(()=>document.querySelector('.holiday-snow').hidden&&document.querySelector('.holiday-public').dataset.holidayMoving==='false'&&window.__holidayQa.pending.size===0);
   await p.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await p.emulateMedia({reducedMotion:'reduce'});await p.waitForFunction(()=>document.querySelector('.holiday-snow').hidden);assert.equal(await button.isVisible(),true);assert.ok(await p.locator('.holiday-bulb').count());assert.equal(await p.locator('.holiday-bulb').first().evaluate(e=>getComputedStyle(e).animationName),'none');await p.emulateMedia({reducedMotion:'no-preference'});
   await p.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));await p.waitForFunction(()=>[...document.querySelectorAll('.holiday-palette-overlay')].every(e=>{const r=e.getBoundingClientRect();return r.bottom>=0&&r.top<=innerHeight;}));await p.evaluate(()=>window.scrollTo(0,0));
   await p.screenshot({path:root+`/screenshots/${engine}-${width}-${theme}-catalog.png`,fullPage:true});
   // Every cover remains a live link; decorations never become a pointer target.
   const href=await p.locator('.catalog-book a').first().getAttribute('href');pageVisits++;await p.locator('.catalog-book a').first().click();await p.waitForURL(origin+href);assert.equal(await p.locator('.holiday-snow').count(),1);
   await visit(origin+'/library');await button.waitFor();await visit(origin+'/updates');await button.waitFor();await visit(origin+'/comics/'+f.slug);await button.waitFor();
   // Write quota failure while reads succeed must not override in-memory choices.
   await button.click();await p.evaluate(()=>{Storage.prototype.setItem=function(){throw new DOMException('QA quota denied','QuotaExceededError');};});await dialog.getByRole('checkbox',{name:'Включить снег',exact:true}).uncheck();assert.equal(await p.locator('.holiday-snow').count(),0);await dialog.getByRole('checkbox',{name:'Включить снег',exact:true}).check();assert.equal(await p.locator('.holiday-snow').count(),1);
   await dialog.getByRole('checkbox',{name:'Включить гирлянду',exact:true}).uncheck();assert.equal(await p.locator('.holiday-palette-overlay').count(),0);await dialog.getByRole('checkbox',{name:'Включить гирлянду',exact:true}).check();await p.waitForFunction(()=>document.querySelector('.holiday-bulb'));
   await dialog.getByRole('button',{name:'Сбросить настройки',exact:true}).click();await p.waitForFunction(()=>document.querySelector('.holiday-frame .holiday-bulb'));assert.equal(await dialog.getByRole('radio',{name:'Уютное Рождество',exact:true}).isChecked(),true);
   await visit(origin+'/admin');assert.equal(await p.locator('.holiday-controls,.holiday-snow,.holiday-palette-overlay').count(),0);assert.equal(await p.locator('[data-holiday-garland="true"]').count(),0);
   const offResponse=await visit(off+'/');catalogue(offResponse.status(),p.url(),await p.locator('.catalog-book h3').allTextContents(),off);assert.equal(await p.locator('.holiday-controls,.holiday-snow,.holiday-palette-overlay').count(),0);assert.equal(await p.locator('[data-holiday-garland="true"]').count(),0);
   await p.locator('.catalog-book').first().scrollIntoViewIfNeeded();const performanceOff=await sampleFrames(p);
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);results.push({engine,width,theme,status:'PASS',frameIntervals:{on:performanceOn,off:performanceOff},palettes:12,minMaxControls:5,hiddenAndMotion:true,storageFallback:true,cozyDefaultRestored:true,offSameImage:true});
  }finally{await c.close();}
 }
 // New session with legacy OFF and read+write denial covers the other storage failure path.
 const c=await b.newContext();const legacyErrors=[];c.on('page',page=>{page.on('pageerror',e=>legacyErrors.push(e.message));page.on('console',e=>{if(e.type()==='error')legacyErrors.push(e.text());});});await c.addCookies([{name:'comic_diary_session',value:f.token,url:origin}]);const p=await c.newPage();await c.addInitScript(()=>{localStorage.setItem('dracoteka-holiday-snow-paused','true');});pageVisits++;await p.goto(origin+'/',{waitUntil:'networkidle'});assert.equal(await p.locator('.holiday-snow').count(),0);await p.getByRole('button',{name:/Праздничное оформление/}).click();await p.evaluate(()=>{Storage.prototype.getItem=()=>{throw Error('denied');};Storage.prototype.setItem=()=>{throw Error('denied');};});await p.getByRole('checkbox',{name:'Включить снег',exact:true}).check();assert.equal(await p.locator('.holiday-snow').count(),1);assert.deepEqual(legacyErrors,[]);await c.close();
 }finally{await b.close();}}
 assert.deepEqual(await counts(),before);const report={status:'PASS',scenarios:results.length,pageVisits,results,syntheticCounts:before,runtimeRole:role,noBusinessWrites:true,noExternalRequests:true,sameBuildRuntimeOnOff:true};await writeFile(root+'/acceptance.json',JSON.stringify(report,null,2));console.log(JSON.stringify({status:'PASS',scenarios:results.length,pageVisits}));
}catch(error){await writeFile(root+'/failure.json',JSON.stringify({name:error.name,message:error.message,stack:error.stack,results},null,2));throw error;}finally{await pool.end();}
