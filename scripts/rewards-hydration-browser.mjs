/** Real production SSR/hydration over HTTPS; synthetic REWARDS fixture only. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash, X509Certificate} from 'node:crypto';
import assert from 'node:assert/strict';

const base = 'https://127.0.0.1:3315';
const fixture = JSON.parse(await fs.readFile('.qa/rewards-ux02/private.json', 'utf8'));
const modulePath = process.env.COSMETICS_PLAYWRIGHT_MODULE;
assert.ok(modulePath, 'Explicit Playwright module required');
const {chromium} = await import(pathToFileURL(path.resolve(modulePath)).href);
const certificate = new X509Certificate(await fs.readFile('.qa/rewards-ux02/cert.pem'));
const pin = createHash('sha256').update(certificate.publicKey.export({type:'spki', format:'der'})).digest('base64');
const browser = await chromium.launch({
  ...(process.platform === 'win32' ? {channel:'msedge'} : {executablePath:process.env.CHROME_BIN ?? '/usr/bin/google-chrome'}),
  headless:true, args:[...(process.platform === 'win32' ? [] : ['--no-sandbox']), '--ignore-certificate-errors-spki-list=' + pin],
});
const output = process.env.COSMETICS_BROWSER_OUTPUT ?? '.qa/rewards-ux02/screenshots';
await fs.mkdir(output, {recursive:true});
const cases = [], errors = [];

async function context({actor, design, theme, locale, timezoneId, javaScriptEnabled = true}) {
  const c = await browser.newContext({locale, timezoneId, javaScriptEnabled});
  c.setDefaultTimeout(15000);
  await c.addCookies([
    ...(actor === null ? [] : [{name:'comic_diary_session', value:fixture.actors[actor].token, url:base}]),
    {name:'dracoteka-design', value:design, url:base},
    {name:'comic-diary-theme', value:theme, url:base},
    {name:'dracoteka-next-theme', value:theme, url:base},
  ]);
  await c.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.origin !== base && u.protocol !== 'data:') {
      errors.push('External fixture request: ' + u.origin);
      return r.abort();
    }
    return r.continue();
  });
  return c;
}
const dateTexts = p => p.locator('.reward-history li, .reward-card-copy small').allTextContents();
try {
  // A browser timezone different from the server is essential: UTC-only CI hid #418.
  for (const design of ['classic', 'next']) for (const theme of ['tea', 'paper', 'night'])
    for (const [locale, timezoneId] of [['ru-RU','Europe/Moscow'], ['en-US','America/Los_Angeles']])
      for (const actor of [0, 1]) {
        const options = {actor, design, theme, locale, timezoneId};
        const route = actor === 0 ? '/admin/frames' : '/account/frames';
        const ssr = await context({...options, javaScriptEnabled:false});
        const serverPage = await ssr.newPage();
        await serverPage.goto(base + route);
        const before = await dateTexts(serverPage);
        assert.ok(before.some(t => /\d{2}\.\d{2}\.\d{4}/.test(t)), 'Fixture must exercise an event/received date');
        await ssr.close();
        const c = await context(options), p = await c.newPage();
        const pageErrors = [], consoleErrors = [];
        p.on('pageerror', e => pageErrors.push(e.message));
        p.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
        await p.goto(base + route, {waitUntil:'networkidle'});
        const after = await dateTexts(p);
        const result = {...options, route, before, after, pageErrors, consoleErrors};
        cases.push(result);
        errors.push(...pageErrors, ...consoleErrors);
        assert.deepEqual(after, before, 'SSR and first client date text must agree: ' + JSON.stringify(options));
        assert.equal(await p.locator('html').getAttribute('data-design'), design);
        assert.equal(await p.locator('html').getAttribute('data-theme'), theme);
        await c.close();
      }
  for (const actor of [null, 1]) {
    const c = await context({actor, design:'classic', theme:'tea', locale:'ru-RU', timezoneId:'Europe/Moscow'});
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(base + '/admin/frames', {waitUntil:'networkidle'});
    if (actor === null) assert.equal(new URL(p.url()).pathname, '/login');
    else await p.getByRole('heading', {name:'Доступ запрещён', exact:true}).waitFor();
    cases.push({actor, route:'/admin/frames', authorizationBoundary:true});
    await c.close();
  }
  assert.deepEqual(errors, [], 'No hydration, console or other browser errors may be ignored');
  console.log('REWARDS_HYDRATION_HTTPS_PASS cases=' + cases.length);
} finally {
  await fs.writeFile(path.join(output, 'hydration.json'), JSON.stringify({cases, errors}, null, 2));
  await browser.close();
}
