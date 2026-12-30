/** Local production-mode React SSR/hydration; no DB, accounts or external origins. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import React from "react";
import { renderToString } from "react-dom/server";
import { HolidayFixture } from "./holiday-fixture.tsx";

const out = resolve(".qa/holiday"); await mkdir(out, {recursive: true});
const {chromium, firefox} = createRequire(resolve(process.env.WD_BROWSER_ROOT ?? ".qa/browser", "package.json"))("playwright-core");
const bundle = await build({stdin:{contents:`import React from 'react'; import {hydrateRoot} from 'react-dom/client'; import {HolidayFixture} from './scripts/holiday-fixture'; hydrateRoot(document.getElementById('root'), React.createElement(HolidayFixture, {enabled: location.pathname !== '/off'}));`,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,define:{"process.env.NODE_ENV":'"production"'},jsx:"automatic"});
const css = await readFile("src/shared/holiday/holiday.css", "utf8");
const asset = await readFile("public/holiday/garland.png");
const fixtureCss = `body{margin:0;padding:24px;background:var(--surface);color:var(--text-primary);font:16px sans-serif;--surface:#181c1d;--surface-raised:#293233;--text-primary:#f5ebd7;--text-accent:#e8bc78;--border:#89754e}body[data-theme=paper]{--surface:#f3ecd9;--surface-raised:#e5d7b8;--text-primary:#362c22}body[data-theme=tea]{--surface:#e5ebd6;--surface-raised:#d2dfc2;--text-primary:#233d32}.fixture-grid{display:grid;grid-template-columns:repeat(2,minmax(0,240px));gap:24px}.fixture-cover{position:relative;overflow:hidden;aspect-ratio:2/3;border-radius:12px;background:var(--surface-raised)}.fixture-cover img{width:100%;height:100%;object-fit:contain}.fixture-cover>div{position:absolute;inset:0}.cover-fallback{display:grid;place-items:center}h1{font-size:24px}button{margin-top:24px;padding:12px}a{color:inherit}@media(max-width:500px){body{padding:16px}.fixture-grid{gap:12px}}`;
const server=createServer((req,res)=>{
 if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text);}
 if(req.url==='/holiday/garland.png'){res.setHeader('content-type','image/png');return res.end(asset);}
 res.setHeader('content-type','text/html; charset=utf-8');res.end(`<!doctype html><html lang="ru"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${fixtureCss}\n${css}</style></head><body><div id="root">${renderToString(React.createElement(HolidayFixture,{enabled:req.url!='/off'}))}</div><script src="/bundle.js"></script></body></html>`);
});
await new Promise(r=>server.listen(3197,'127.0.0.1',r));
const results=[];
try {
 for(const engine of ['chromium','firefox']){
  const browser=await (engine==='chromium'?chromium.launch({headless:true,...(process.env.HOLIDAY_CHROMIUM?{executablePath:process.env.HOLIDAY_CHROMIUM}:process.platform==='win32'?{channel:'msedge'}:{})}):firefox.launch({headless:true,...(process.env.HOLIDAY_FIREFOX?{executablePath:process.env.HOLIDAY_FIREFOX}:{})}));
  try{
   for(const width of [390,1280]) for(const theme of ['night','paper','tea']){
    const context=await browser.newContext({viewport:{width,height:900}}); const page=await context.newPage();const errors=[];
    page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.goto('http://127.0.0.1:3197/');await page.evaluate(t=>document.body.dataset.theme=t,theme);
    await page.waitForFunction(()=>document.querySelector('.fixture-cover img')?.complete);
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.holiday-snow').count(),1);
    assert.equal(await page.locator('.holiday-snow').evaluate(c=>getComputedStyle(c).pointerEvents),'none');
    assert.match(await page.locator('.holiday-cover').first().evaluate(c=>getComputedStyle(c,'::after').backgroundImage),/garland.png/);
    await page.locator('#under-snow').click();assert.equal(await page.locator('body').getAttribute('data-clicked'),'true');
    await page.screenshot({path:resolve(out,`${engine}-${width}-${theme}.png`),fullPage:true});
    await page.getByRole('button',{name:'Выключить снег'}).click();assert.equal(await page.locator('.holiday-snow').count(),0);
    await page.reload();await page.getByRole('button',{name:'Включить снег'}).waitFor();assert.equal(await page.locator('.holiday-snow').count(),0);
    await page.getByRole('button',{name:'Включить снег'}).click();assert.equal(await page.locator('.holiday-snow').count(),1);
    await page.emulateMedia({reducedMotion:'reduce'});await page.waitForFunction(()=>document.querySelector('.holiday-snow').hidden);assert.equal(await page.locator('.holiday-snow').isVisible(),false);
    await page.emulateMedia({reducedMotion:'no-preference'});await page.waitForFunction(()=>!document.querySelector('.holiday-snow').hidden);
    await page.goto('http://127.0.0.1:3197/off');assert.equal(await page.locator('.holiday-snow').count(),0);assert.equal(await page.locator('.holiday-cover').first().evaluate(c=>getComputedStyle(c,'::after').content),'none');
    assert.deepEqual(errors,[]);results.push({engine,width,theme,status:'PASS',errors});await context.close();
   }
  }finally{await browser.close();}
 }
 await writeFile(resolve(out,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({scenarios:results.length,status:'PASS',screenshots:out}));
}finally{await new Promise(r=>server.close(r));}
