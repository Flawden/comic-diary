import {Pool} from 'pg';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
if(process.env.DATABASE_URL!=='postgresql://reader_chapters:reader_chapters_disposable@127.0.0.1:55770/reader_chapters')throw Error('Explicit local disposable chapter database required');
const {chromium,firefox,webkit}=await import(process.env.READER_PLAYWRIGHT_MODULE);
const pool=new Pool({connectionString:process.env.DATABASE_URL}),origin='http://127.0.0.1:3131',results=[];
try{for(const [name,type] of Object.entries({chromium,firefox,webkit})){
 const b=await type.launch({headless:true,...(name==='chromium'?{executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}:{})});
 try{const uid=(await pool.query("INSERT INTO users(email,display_name,role,email_verified_at) VALUES($1,'Mode regression','USER',now()) RETURNING id",[randomUUID()+'@example.invalid'])).rows[0].id;
 for(const id of [1,2,3])await pool.query('INSERT INTO user_comics(user_id,comic_id,in_library) VALUES($1,$2,true)',[uid,id]);
 const token=randomBytes(32).toString('base64url');await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",[uid,createHash('sha256').update(token).digest('hex')]);
 const c=await b.newContext({viewport:{width:2530,height:1300}});await c.addCookies([{name:'comic_diary_session',value:token,url:origin}]);const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 // The exact same choice must carry WHOLE -> SINGLE -> MULTI, including a full reload.
 await p.goto(origin+'/read/1');await p.locator('.reader-images canvas[data-ready]').first().waitFor();await p.getByRole('button',{name:'Настройки',exact:true}).click();await p.getByRole('button',{name:'Страницы',exact:true}).click();await p.getByRole('button',{name:'Закрыть настройки'}).click();
 for(const path of ['/read/1','/read/2/chapter/1','/read/3/chapter/6']){
  await p.waitForTimeout(1800);await p.goto(origin+path);await p.locator('.reader-images canvas[data-ready]').first().waitFor();let s=p.locator('.reader-images .reader-surface').first();assert.match(await s.getAttribute('class'),/is-single/);
  let r=await s.boundingBox(),x=r.x+r.width*.6,y=r.y+r.height*.45;await p.mouse.move(x,y);await p.mouse.wheel(0,-100);await p.waitForTimeout(300);assert.ok(Number(await s.getAttribute('data-scale'))>1.3);
  const before=await s.locator('canvas').evaluate(e=>e.style.transform);await p.mouse.down();await p.mouse.move(x-100,y+80,{steps:5});await p.mouse.up();await p.waitForTimeout(200);assert.notEqual(await s.locator('canvas').evaluate(e=>e.style.transform),before);
  // At fitted scale, horizontal drag turns pages in every catalog type.
  await p.keyboard.press('0');await p.waitForTimeout(250);r=await s.boundingBox();await p.mouse.move(r.x+r.width*.7,r.y+r.height*.5);await p.mouse.down();await p.mouse.move(r.x+r.width*.3,r.y+r.height*.5,{steps:10});await p.mouse.up();await p.waitForTimeout(350);assert.equal(await p.getByLabel('Страница',{exact:true}).inputValue(),'2');
  // The mode switch is directly accessible while the main controls are hidden.
  await p.keyboard.press('i');await p.locator('.reader-immersed').waitFor();await p.getByRole('button',{name:'Режим чтения',exact:true}).click();await p.waitForTimeout(250);s=p.locator('.reader-images .reader-surface').first();assert.doesNotMatch(await s.getAttribute('class'),/is-single/);await p.evaluate(()=>scrollTo(0,0));await p.waitForTimeout(300);
  r=await s.boundingBox();await p.mouse.move(r.x+r.width/2,Math.min(600,r.y+r.height/2));const dragStart=await p.evaluate(()=>scrollY);await p.mouse.down();await p.mouse.move(r.x+r.width/2,Math.min(600,r.y+r.height/2)-180,{steps:10});await p.mouse.up();await p.waitForTimeout(200);assert.ok((await p.evaluate(()=>scrollY))>dragStart+100,'mouse drag scrolls the continuous strip');
  // Traverse the actual strip with wheel events; every page must decode, not just page one.
  await p.evaluate(()=>scrollTo(0,0));const total=await p.locator('[data-reader-page]').count(),seen=new Set();for(let i=0;i<100&&seen.size<total;i++){await p.waitForTimeout(150);for(const id of await p.locator('[data-reader-page]').evaluateAll(es=>es.filter(e=>{const r=e.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0&&e.querySelector('canvas[data-ready]')}).map(e=>e.dataset.readerPage)))seen.add(id);if(seen.size<total){await p.mouse.move(900,600);await p.mouse.wheel(0,550);}}assert.equal(seen.size,total,'all pages render while scrolling through the strip');await p.evaluate(()=>scrollTo(0,0));await p.waitForTimeout(250);s=p.locator('.reader-images .reader-surface').first();r=await s.boundingBox();await p.mouse.move(r.x+r.width/2,Math.min(600,r.y+r.height/2));const scale=await s.getAttribute('data-scale');await p.mouse.wheel(0,100);await p.waitForTimeout(200);assert.equal(await s.getAttribute('data-scale'),scale);
  await p.keyboard.down('Control');await p.mouse.wheel(0,-100);await p.keyboard.up('Control');await p.waitForTimeout(200);assert.ok(Number(await s.getAttribute('data-scale'))>1.3);
  await p.getByRole('button',{name:'Режим чтения',exact:true}).click();await p.locator('.reader-images .is-single').first().waitFor();await p.screenshot({path:'.qa/reader-chapters/'+name+'-mode-'+path.replaceAll('/','-')+'.png'});
  // Reload preserves both the shared preference and the ordinary cursor machinery.
  await p.waitForTimeout(1800);await p.reload();await p.locator('.reader-images .is-single canvas[data-ready]').first().waitFor();results.push({browser:name,path,singleWheelZoom:true,pan:true,swipeToNextPage:true,mouseDragScroll:true,allStripPagesRendered:total,verticalCtrlZoom:true,verticalScroll:true,immersedModeSwitch:true,reloadPreference:true});
 }
 console.log(JSON.stringify({browser:name,scenarios:results.filter(x=>x.browser===name).length,errors}));assert.deepEqual(errors,[]);await c.close();
 }finally{await b.close()}
}
 await fs.writeFile('.qa/reader-chapters/mode-consistency.json',JSON.stringify({status:'PASS',results},null,2));console.log(JSON.stringify({status:'PASS',scenarios:results.length}));
}finally{await pool.end()}
