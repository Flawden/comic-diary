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

const out = resolve(".qa/holiday-stage-sync"); await mkdir(out, {recursive: true});
const {chromium, firefox} = createRequire(resolve(process.env.WD_BROWSER_ROOT ?? ".qa/browser", "package.json"))("playwright-core");
const bundle = await build({stdin:{contents:`import React from 'react'; import {hydrateRoot} from 'react-dom/client'; import {HolidayFixture} from './scripts/holiday-fixture'; hydrateRoot(document.getElementById('root'), React.createElement(HolidayFixture, {enabled: location.pathname !== '/off'}));`,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,define:{"process.env.NODE_ENV":'"production"'},jsx:"automatic"});
const css = (await Promise.all(['src/shared/theme/tokens.css','src/shared/theme/design-themes.css','src/shared/theme/classic.css','src/shared/holiday/holiday.css'].map(p=>readFile(p,'utf8')))).join('\n');
const fixtureCss = `body{margin:0;padding:24px;background:var(--surface);color:var(--text-primary);font:16px sans-serif;--surface:var(--cd-surface);--surface-raised:var(--cd-surface-raised);--text-primary:var(--cd-text-primary);--text-secondary:var(--cd-text-secondary);--text-accent:var(--cd-text-accent);--border:var(--cd-border)}.fixture-grid{display:grid;grid-template-columns:repeat(3,minmax(0,280px));gap:24px}.fixture-card{border:1px solid var(--border);border-radius:14px;padding:12px;background:var(--surface-raised)}.fixture-description{min-height:145px}.fixture-description h2{font-size:18px}.fixture-cover{position:relative;overflow:hidden;aspect-ratio:2/3;border-radius:12px;background:var(--surface-raised)}.fixture-cover img{width:100%;height:100%;object-fit:contain}.fixture-cover>div{position:absolute;inset:0}.cover-fallback{display:grid;place-items:center}h1{font-size:24px}button{margin-top:24px;padding:12px}a{color:inherit}@media(max-width:500px){body{padding:16px}.fixture-grid{gap:24px;grid-template-columns:1fr}}`;
const server=createServer((req,res)=>{
 if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text);}
 res.setHeader('content-type','text/html; charset=utf-8');res.end(`<!doctype html><html lang="ru"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${fixtureCss}\n${css}</style></head><body><div id="root">${renderToString(React.createElement(HolidayFixture,{enabled:req.url!='/off'}))}</div><script src="/bundle.js"></script></body></html>`);
});
await new Promise(r=>server.listen(3197,'127.0.0.1',r));

const results=[];
try {
 for(const engine of ['chromium','firefox']){
 const browser=await(engine==='chromium'?chromium.launch({headless:true,...(process.platform==='win32'?{channel:'msedge'}:{})}):firefox.launch({headless:true,...(process.env.HOLIDAY_FIREFOX?{executablePath:process.env.HOLIDAY_FIREFOX}:process.platform==='win32'?{executablePath:process.env.LOCALAPPDATA+'/ms-playwright/firefox-1538/firefox/firefox.exe'}:{})}));
 try{for(const design of ['classic','next'])for(const width of [390,1280])for(const theme of ['night','paper','tea']){
 const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto('http://127.0.0.1:3197/');await page.evaluate(({design,theme})=>{document.documentElement.dataset.design=design;document.documentElement.dataset.theme=theme;document.body.classList.toggle('dracoteka-1',design==='next');},{design,theme});
 await page.waitForSelector('.holiday-palette-overlay');
 const border=await page.locator('.holiday-frame').first().evaluate(e=>{const frame=e.getBoundingClientRect(),overlay=e.querySelector('.holiday-palette-overlay').getBoundingClientRect(),cover=e.querySelector('.fixture-cover').getBoundingClientRect();return {frame:frame.height,cover:cover.height,overlay:overlay.height,top:overlay.top-frame.top,parent:e.querySelector('.holiday-palette-overlay').parentElement===e};});
 assert.ok(border.parent&&border.frame>border.cover+140&&border.overlay>border.frame&&border.top<0);
 assert.equal(await page.locator('.fixture-cover .holiday-palette-overlay').count(),0);
 assert.ok(await page.locator('.holiday-bulb').count()<=384);
 await page.screenshot({path:resolve(out,`${engine}-${design}-${width}-${theme}-cards.png`),fullPage:true});
 await page.getByRole('button',{name:/Праздничное оформление/}).click();
 assert.equal(await page.getByRole('radio').count(),12);assert.equal(await page.getByText('Оригинальная гирлянда',{exact:true}).count(),0);
 assert.equal(await page.getByRole('slider',{name:'Свечение',exact:true}).isEnabled(),true);
 assert.equal(await page.locator('.holiday-severus').evaluate(e=>getComputedStyle(e).color),'rgba(0, 0, 0, 0)');
 await page.locator('.holiday-severus').click();assert.equal(await page.locator('.holiday-severus').getAttribute('aria-pressed'),'true');
 await page.locator('.holiday-severus').click();assert.equal(await page.locator('.holiday-severus').getAttribute('aria-pressed'),'false');
 for(const radio of await page.getByRole('radio').all()){await radio.check();assert.equal(await radio.isChecked(),true);}
 for(const extreme of ['min','max']){
 for(const slider of await page.getByRole('slider').all()){await slider.focus();await slider.press(extreme==='min'?'Home':'End');}
 await page.waitForTimeout(70);assert.ok(await page.locator('.holiday-bulb').count()<=384);assert.equal(await page.locator('.holiday-snow').count(),1);
 }
 await page.getByRole('button',{name:'Сбросить настройки'}).click();assert.equal(await page.locator('input[value="classic"]').isChecked(),true);
 await page.locator('.holiday-panel').evaluate(e=>e.scrollTop=0);
 await page.screenshot({path:resolve(out,`${engine}-${design}-${width}-${theme}-panel.png`)});
 await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
 await page.locator('#cover-link').click();assert.match(page.url(),/#opened$/);
 await page.emulateMedia({reducedMotion:'reduce'});await page.waitForFunction(()=>document.querySelector('.holiday-snow').hidden);assert.equal(await page.locator('.holiday-public').getAttribute('data-holiday-moving'),'false');
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.evaluate(()=>localStorage.setItem('dracoteka-holiday-settings-v2',JSON.stringify({palette:'original',snow:false,spacing:77,size:11})));
 await page.reload();await page.getByRole('button',{name:/Праздничное оформление/}).click();
 assert.equal(await page.locator('input[value="classic"]').isChecked(),true);assert.equal(await page.getByRole('checkbox',{name:'Включить снег',exact:true}).isChecked(),false);assert.equal(await page.getByRole('slider',{name:'Размер ламп',exact:true}).inputValue(),'11');
 await page.goto('http://127.0.0.1:3197/off');assert.equal(await page.locator('.holiday-snow,.holiday-palette-overlay').count(),0);
 assert.deepEqual(errors,[]);results.push({engine,design,width,theme,border,status:'PASS'});await context.close();
 }}finally{await browser.close();}
 }
 await writeFile(resolve(out,'browser-results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({scenarios:results.length,status:'PASS',fixtureOnly:true}));
}finally{await new Promise(r=>server.close(r));}
