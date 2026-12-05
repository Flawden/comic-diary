/** Real React forms, isolated localhost fixture, synthetic tokens, no real auth/DB. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.UX_PLAYWRIGHT_MODULE || 'playwright');
const output = resolve('.qa/ux-fix-01');
const before = process.env.UX_BEFORE === '1';
await mkdir(output, { recursive: true });
const compiled = await build({ stdin: { contents: `
 import React from 'react'; import {createRoot} from 'react-dom/client';
 import {AccountEmailVerificationForm} from './src/app/account/AccountEmailVerificationForm';
 import {ActivationForm} from './src/app/activate/ActivationForm';
 import {ResetPasswordForm} from './src/app/reset-password/ResetPasswordForm';
 const kind=location.pathname;
 createRoot(document.getElementById('root')).render(kind==='/account'?
 <AccountEmailVerificationForm requestEnabled={false}/>:kind==='/activate'?
 <ActivationForm enabled={true}/>:<ResetPasswordForm enabled={true}/>);
 `, resolveDir: process.cwd(), loader: 'tsx' },
 bundle: true, write: false, outdir: output, jsx: 'automatic',
 plugins: [{ name: 'no-next-server', setup(b) {
   if(before)b.onLoad({filter:/AccountEmailVerificationForm\.tsx$/},a=>({loader:'tsx',resolveDir:dirname(a.path),
     contents:execFileSync('git',['show','f39ed4df31533fdd718303a468330c1b2baa8387:src/app/account/AccountEmailVerificationForm.tsx'],{encoding:'utf8'})}));
   b.onResolve({filter:/^next\/(link|navigation)$/}, a => ({path:a.path,namespace:'stub'}));
   b.onLoad({filter:/.*/,namespace:'stub'}, a => ({loader:'jsx',resolveDir:process.cwd(),contents:a.path.endsWith('link')?
     'import React from "react";export default function Link(p){return <a {...p}/>;}':
     'export const useRouter=()=>({refresh(){}});'}));
 } }],
});
const js = compiled.outputFiles.find(f=>f.path.endsWith('.js')).text;
const css = compiled.outputFiles.find(f=>f.path.endsWith('.css'))?.text || '';
const server = createServer((req,res)=>{
 if(req.method!=='GET'){res.writeHead(405);res.end();return;}
 if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');res.end(js);return;}
 res.setHeader('content-type','text/html');
 res.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
 :root{--surface:#10291e;--background:#071d15;--surface-raised:#1b382a;--border:#60775b;--primary:#c7d79c;--primary-foreground:#142d20;--text-primary:#f5efd7;--text-secondary:#d1cfb9;--muted:#ccc;--cd-font-display:Georgia}
 *{box-sizing:border-box}fieldset{min-width:0}body{background:var(--background);color:var(--text-primary);font:16px Arial;margin:0;padding:16px}main{max-width:560px;margin:20px auto}input{box-sizing:border-box;width:100%;font-size:16px;padding:12px}label{display:block;margin:16px 0}button{padding:12px}span{overflow-wrap:anywhere}input:focus-visible,button:focus-visible{outline:2px solid var(--primary)}${css}
 </style><main><h1>Проверка кода подтверждения</h1><div id="root"></div></main><script src="/fixture.js"></script></html>`);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({executablePath:process.env.UX_BROWSER_EXECUTABLE,headless:true});
const token='aB_9-'.repeat(8)+'Zx0';
const checks=[];
try {
 for(const width of (before?[390]:[320,390,1440])) for(const kind of (before?['account']:['account','activate','reset-password'])) {
  const context=await browser.newContext({viewport:{width,height:900}});
  const page=await context.newPage();
  let scenario='invalid',posts=0;
  await context.route('**/*',async route=>{
   const request=route.request();const url=new URL(request.url());
   if(url.origin!==origin)return route.abort();
   if(request.method()==='POST'){
    posts++;assert.equal(request.postDataJSON().token,token);
    if(scenario==='offline')return route.abort();
    const status=scenario==='success'?200:scenario==='rate'?429:scenario==='disabled'?503:400;
    return route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{ok:true}:{error:'invalid_or_expired_token'})});
   }
   return route.continue();
  });
  try {
   await page.goto(origin+'/'+kind);
   if(kind==='account')await page.getByRole('button',{name:'Подтвердить почту',exact:true}).click();
   const input=page.getByLabel({account:'Код из письма',activate:'Одноразовый код из письма','reset-password':'Код восстановления'}[kind],{exact:true});await input.waitFor();
   if(before){
    await input.fill(token);await page.locator('input[name=currentPassword]').fill('Synthetic-password-123');
    await page.locator('form button[type=submit]').click();await page.getByRole('alert').waitFor();
    assert.equal(await input.inputValue(),'');
    await page.screenshot({path:join(output,'account-390-before.png'),fullPage:true});
    checks.push({width,kind,oldErrorClearsCode:true});continue;
   }
   assert.equal(await input.getAttribute('autocomplete'),'one-time-code');
   // Native constraint validation, not just string inspection: an invalid HTML
   // v-mode pattern would silently stop enforcing patternMismatch altogether.
   assert.ok(await input.evaluate(e=>new RegExp(e.pattern,'v').unicodeSets));
   await input.fill(token);
   assert.deepEqual(await input.evaluate(e=>({valid:e.checkValidity(),mismatch:e.validity.patternMismatch})),{valid:true,mismatch:false});
   const invalidTokens=['!','+','/',' ','Ж','[',']','\\'].map(c=>c+'A'.repeat(42));
   for(const invalid of invalidTokens){
    await input.fill(invalid);
    assert.deepEqual(await input.evaluate(e=>({valid:e.checkValidity(),mismatch:e.validity.patternMismatch})),{valid:false,mismatch:true});
   }
   // Browser ClipboardEvent exercises the real paste handler, including surrounding whitespace.
   await input.evaluate((element,value)=>{const data=new DataTransfer();data.setData('text','\n '+value+' \n');element.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));},token);
   assert.equal(await input.inputValue(),token);
   await input.press('End');await input.press('Backspace');assert.equal(await input.inputValue(),token.slice(0,-1));
   await input.press('0');assert.equal(await input.inputValue(),token);
   await input.press('Home');await input.press('Delete');assert.equal(await input.inputValue(),token.slice(1));
   await input.press('Home');await input.press('a');assert.equal(await input.inputValue(),token);
   if(kind==='account')await page.locator('input[name=currentPassword]').fill('Synthetic-password-123');
   else {
    await page.locator('input[name=newPassword]').fill('Synthetic-password-123');
    await page.locator('input[name=newPasswordConfirm]').fill('Synthetic-password-123');
   }
   const button=page.locator('form button[type=submit]');
   for(const value of ['invalid','rate','disabled','offline']) {
    scenario=value;await button.click();await page.getByRole('alert').waitFor();
    await assert.doesNotReject(()=>button.waitFor({state:'visible'}));
    await page.waitForFunction(()=>!document.querySelector('form button[type=submit]')?.disabled);
    assert.equal(await input.inputValue(),token,`${kind}/${value}: pasted token retained`);
   }
   await page.screenshot({path:join(output,`${kind}-${width}-after.png`),fullPage:true});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   scenario='success';await button.click();await input.waitFor({state:'detached'});
   assert.equal(await page.locator('input[name=token]').count(),0);
   checks.push({width,kind,paste:true,editing:true,errorsRetainCode:true,success:true,posts,
     htmlPatternVMode:true,validHyphenAndUnderscore:true,invalidPatternCases:invalidTokens.length});
  }finally{await context.close();}
 }
 await writeFile(join(output,before?'before-results.json':'browser-results.json'),JSON.stringify({checks,realForms:true,nextRouterStubbed:true,authPostsMocked:true,productionNetwork:false},null,2));
 console.log(`UX-FIX-01: ${checks.length} browser scenarios PASS`);
}finally{await browser.close();await new Promise(r=>server.close(r));}
