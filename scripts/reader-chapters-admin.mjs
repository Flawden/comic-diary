import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import path from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
const {chromium}=await import(process.env.READER_PLAYWRIGHT_MODULE??pathToFileURL('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1204-861-0_26.1204.861.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright/index.mjs').href);
const out='.qa/reader-chapters',origin='http://127.0.0.1:3131',pool=new Pool({connectionString:'postgresql://reader_chapters:reader_chapters_disposable@127.0.0.1:55770/reader_chapters'}),q=(s,v=[])=>pool.query(s,v);
async function main(){
 const demo=JSON.parse(await readFile(out+'/demo.json','utf8')),image=await readFile('public/images/fantasy-editorial/catalog/catalog-fireplace-dragon.webp');await mkdir(out,{recursive:true});
 const category=(await q('INSERT INTO categories(slug,name) VALUES($1,$2) RETURNING id',['chapter-upload-'+randomUUID(),'Технические тесты загрузки'])).rows[0].id;
 const b=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true}),result={checks:[],sizes:[],errors:[]};
 try{
  const c=await b.newContext({viewport:{width:1440,height:1100}});c.on('page',p=>p.on('dialog',d=>d.accept()));
  const token=randomBytes(32).toString('base64url');await q("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",[demo.accounts.editor.userId,createHash('sha256').update(token).digest('hex')]);await c.addCookies([{name:'comic_diary_session',value:token,url:origin}]);
  const p=await c.newPage();p.on('pageerror',e=>result.errors.push(e.message));
  for(const n of [20,100,500]){
   const title=`Загрузка ${n} страниц · ${randomBytes(3).toString('hex')}`,id=(await q('INSERT INTO comics(slug,title,category_id) VALUES($1,$2,$3) RETURNING id',['chapter-admin-'+randomUUID(),title,category])).rows[0].id;
   await q("INSERT INTO comic_reading_settings(comic_id,mode,revision) VALUES($1,'SINGLE',1)",[id]);
   const chapterId=(await q("INSERT INTO chapters(comic_id,display_code,title,status,sort_order,page_count,reading_minutes) VALUES($1,'1','Тестовая глава','RELEASED',1,$2,10) RETURNING id",[id,n])).rows[0].id;
   await p.goto(origin+'/admin/comics');await p.getByPlaceholder('Название или slug').fill(title);await p.getByRole('button',{name:new RegExp(title)}).click();await p.getByRole('button',{name:'Главы',exact:true}).click();
   const panel=p.locator('.reader-catalog-panel:visible').first();await panel.locator('summary').click();await panel.locator('.reader-admin').waitFor();
   const folder=path.resolve(out,'upload-materials',String(id));await mkdir(folder,{recursive:true});const paths=[],files=[];for(let i=n;i>=1;i--){const format=['jpeg','png','webp'][i%3],width=i%2?480:640,height=i%2?700:420;const buffer=await sharp(image).resize(width,height,{fit:'cover'}).toFormat(format).toBuffer();const name=`page-${i}.${format==='jpeg'?'jpg':format}`,file=path.join(folder,name);await writeFile(file,buffer);paths.push(file);files.push({name,bytes:buffer.length});}
   const start=performance.now();await panel.getByLabel('Страницы произведения').setInputFiles(paths);await panel.getByRole('button',{name:'Страница 1 вниз',exact:true}).waitFor();
   assert.match(await panel.locator('.reader-admin-row span').first().innerText(),/page-1\./);await panel.getByRole('button',{name:'Страница 1 вниз',exact:true}).click();await p.waitForFunction(()=>[...document.querySelectorAll('.reader-catalog-panel')].filter(e=>e.getClientRects().length)[0]?.querySelector('.reader-admin-row span')?.textContent?.includes('page-2.'),null,{timeout:10000});assert.match(await panel.locator('.reader-admin-row span').first().innerText(),/page-2\./);
   let calls=0;await p.route('**/api/reader/upload/*',route=>{calls++;return calls===1?route.abort():route.continue();});
   await panel.getByRole('button',{name:'Загрузить / повторить неудачные',exact:true}).click();await panel.locator('[role=status]').filter({hasText:'Не загружено: 1'}).waitFor({timeout:180000});assert.equal(calls,n);
   await panel.getByRole('button',{name:'Загрузить / повторить неудачные',exact:true}).click();await panel.locator('[role=status]').filter({hasText:'Все страницы проверены'}).waitFor({timeout:30000});assert.equal(calls,n+1);await p.unroute('**/api/reader/upload/*');
   const elapsed=Math.round(performance.now()-start),edition=(await q('SELECT * FROM reader_editions WHERE comic_id=$1 AND chapter_id=$2 ORDER BY created_at DESC LIMIT 1',[id,chapterId])).rows[0];
   assert.equal((await q('SELECT count(*) n FROM chapters WHERE comic_id=$1',[id])).rows[0].n,'1');assert.equal((await q("SELECT count(*) n FROM reader_pages WHERE edition_id=$1 AND status='READY'",[edition.id])).rows[0].n,String(n));
   const href=await panel.getByRole('link',{name:'Предпросмотр',exact:true}).getAttribute('href'),preview=await c.newPage();await preview.goto(origin+href);await preview.locator('.reader-images canvas[data-ready]').first().waitFor();await preview.getByRole('button',{name:'Миниатюры страниц'}).click();await preview.getByRole('button',{name:/Все страницы/}).click();await preview.locator('.reader-grid-scroll').waitFor();await preview.waitForTimeout(500);
   const thumbs=await preview.locator('.reader-grid-scroll canvas').count();assert.ok(thumbs<100);await preview.locator('.reader-grid-scroll').evaluate(e=>e.scrollTo(0,e.scrollHeight));await preview.getByRole('button',{name:'Открыть страницу '+n,exact:true}).click();assert.equal(await preview.getByLabel('Страница',{exact:true}).inputValue(),String(n));const full=await preview.locator('.reader-images canvas').count();assert.ok(full<=3);
   await preview.screenshot({path:`${out}/admin-preview-${n}.png`});assert.equal((await q('SELECT count(*) n FROM reader_progress WHERE user_id=$1 AND edition_id=$2',[demo.accounts.editor.userId,edition.id])).rows[0].n,'0');await preview.close();
   await panel.getByRole('button',{name:'Опубликовать',exact:true}).click();await panel.locator('[role=status]').filter({hasText:'Редакция опубликована'}).waitFor();
   assert.equal((await q('SELECT published_reader_edition_id FROM chapters WHERE id=$1',[chapterId])).rows[0].published_reader_edition_id,edition.id);
   const diagnostics=await(await c.request.get(origin+`/api/reader/diagnostics?comicId=${id}&chapterId=${chapterId}`)).json();assert.ok(diagnostics.maxActive<=1);assert.ok(diagnostics.maxWaiting<=2);
   result.sizes.push({pages:n,comicId:id,chapterId,editionId:edition.id,uploadAndSingleRetryMs:elapsed,uploadCalls:calls,thumbnailCanvases:thumbs,fullCanvases:full,sourceBytes:files.reduce((s,f)=>s+f.bytes,0),serverMemory:diagnostics.memory,maxActiveDecode:diagnostics.maxActive,maxWaitingDecode:diagnostics.maxWaiting,existingChapterIdentityPreserved:true});
  }
  result.checks.push('T13 editor uploads through existing catalog chapter panel: 20/100/500 real JPEG PNG WebP; natural sort, reorder, single failed transfer retry only, preview isolation and atomic publication');
  result.checks.push('T15 bounded thumbnail grid and decoded surfaces in previews');assert.deepEqual(result.errors,[]);result.status='PASS';await writeFile(out+'/admin.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 }finally{await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>pool.end());
