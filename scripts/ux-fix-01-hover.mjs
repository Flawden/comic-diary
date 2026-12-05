/** Actual styles + representative chapter DOM; no production login or user data. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.UX_PLAYWRIGHT_MODULE||'playwright');
const out=resolve('.qa/ux-fix-01');await mkdir(out,{recursive:true});
const file='src/modules/library/components/work-presentation.css';
const before=execFileSync('git',['show','f39ed4df31533fdd718303a468330c1b2baa8387:'+file],{encoding:'utf8'});
const after=await readFile(file,'utf8');
const global=await postcss([tailwind({base:process.cwd()})]).process(await readFile('src/app/globals.css','utf8'),{from:resolve('src/app/globals.css')});
const server=createServer(async(req,res)=>{
 if(req.method!=='GET'){res.writeHead(405);res.end();return;}
 const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname.startsWith('/art/')||url.pathname.startsWith('/images/')||url.pathname.startsWith('/fonts/')){
  const path=resolve('public','.'+url.pathname);
  if(!path.startsWith(resolve('public')+'/')&&!path.startsWith(resolve('public')+'\\')){res.writeHead(404);res.end();return;}
  try{res.end(await readFile(path));}catch{res.writeHead(404);res.end();}return;
 }
 res.setHeader('content-type','text/html;charset=utf-8');
 res.end(`<!doctype html><html lang="ru" data-theme="${url.searchParams.get('theme')||'tea'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${global.css}\n${url.searchParams.get('before')?before:after}\nbody{padding:24px}main{max-width:1150px;margin:auto}.wd-work{min-width:0}</style>
 <main class="wd-work"><h1>Главы · 2</h1><section class="chapter-panel chapter-panel--ux08"><div class="wd-volume wd-flat-summary"><header class="wd-volume-summary"><h2>Основная история</h2><p>2 главы · 40 стр. · ≈ 6 мин</p></header><ul class="wd-chapters">
 ${['Глава с длинным названием — переход по всей карточке','Собака в окне'].map((title,i)=>`<li class="wd-row wd08-row wd08-row--linked" data-ux08-art="${i}"><a class="wd08-card-link" href="/read" target="_blank" aria-label="Читать ${title}"></a><span class="wd08-art" aria-hidden="true"></span><span class="wd08-index">♧</span><div class="wd08-main"><span class="wd08-code">Глава ${i+1}</span><div class="wd-row-title"><span class="wd08-heading">${title}</span></div><div class="wd08-state-line">◷ ≈ 3 мин</div></div><div class="wd08-actions"><span>20 стр. ☆ 5,0</span><button type="button" class="wd-score" onclick="this.dataset.clicked='yes'">Моя оценка</button></div></li>`).join('')}
 </ul></div></section><p id="copy-text">Этот текст можно выделить и скопировать обычным способом.</p></main>`);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath:process.env.UX_BROWSER_EXECUTABLE,headless:true});const checks=[];
try{
 for(const theme of ['tea','paper','night'])for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});const page=await context.newPage();
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try{
   let oldBackground;
   for(const old of [true,false]){
    await page.goto(`${origin}/?theme=${theme}${old?'&before=1':''}`);
    const heading=page.locator('.wd08-heading').first(),row=page.locator('.wd08-row').first();
    const normal=await row.evaluate(e=>getComputedStyle(e).backgroundColor);
    await row.hover();
    const bg=await heading.evaluate(e=>getComputedStyle(e).backgroundColor);
    if(old){assert.notEqual(bg,'rgba(0, 0, 0, 0)');oldBackground=bg;}
    else {
     assert.equal(bg,'rgba(0, 0, 0, 0)');
     assert.notEqual(await row.evaluate(e=>getComputedStyle(e).backgroundColor),normal);
     await page.locator('.wd-score').first().click();assert.equal(await page.locator('.wd-score').first().getAttribute('data-clicked'),'yes');
     await page.keyboard.press('Tab');
     await page.locator('.wd08-card-link').first().focus();
     assert.notEqual(await page.locator('.wd08-card-link').first().evaluate(e=>getComputedStyle(e).outlineStyle),'none');
     const selected=await page.locator('#copy-text').evaluate(e=>{const r=document.createRange();r.selectNodeContents(e);const s=getSelection();s.removeAllRanges();s.addRange(r);return {text:s.toString(),select:getComputedStyle(e).userSelect};});
     assert.ok(selected.text.includes('скопировать'));assert.notEqual(selected.select,'none');
     await page.evaluate(()=>getSelection().removeAllRanges());
     checks.push({theme,width,oldBackground,bg,cardHover:true,focus:true,independentButton:true,textSelectable:true});
    }
    await page.screenshot({path:join(out,`chapters-${theme}-${width}-${old?'before':'after'}.png`),fullPage:true});
   }
  }finally{await context.close();}
 }
 await writeFile(join(out,'hover-results.json'),JSON.stringify({checks,actualStyles:true,representativeChapterDOM:true,productionAuthNotUsed:true},null,2));
 console.log(`UX-FIX-01 hover: ${checks.length} comparisons PASS`);
}finally{await browser.close();await new Promise(r=>server.close(r));}
