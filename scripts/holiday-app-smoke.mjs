/** Existing production build, synthetic unreachable DB, local login page only. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const {chromium}=createRequire(resolve('.qa/browser/package.json'))('playwright-core');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const page=await browser.newPage();const errors=[];
 page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 const res=await page.goto('http://127.0.0.1:3198/login');assert.equal(res.status(),200);
 await page.getByRole('button',{name:'Выключить снег'}).waitFor();
 assert.equal(await page.locator('[data-holiday-garland="true"]').count(),1);
 assert.equal(await page.locator('.holiday-snow').count(),1);
 await page.screenshot({path:'.qa/holiday/app-login.png',fullPage:true});
 await page.getByRole('button',{name:'Выключить снег'}).click();await page.reload();
 await page.getByRole('button',{name:'Включить снег'}).waitFor();
 assert.equal(await page.locator('.holiday-snow').count(),0);assert.deepEqual(errors,[]);
 console.log('ACTUAL_NEXT_PRODUCTION_BUILD_LOGIN_RUNTIME_FLAGS_HYDRATION_PASS');
}finally{await browser.close();}
