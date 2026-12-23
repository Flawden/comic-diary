import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import pg from 'pg';
import { pathToFileURL } from 'node:url';
const base = process.env.COSMETICS_BROWSER_BASE ?? 'http://127.0.0.1:3315';
const u = new URL(base);
if (u.hostname !== '127.0.0.1' || u.port !== '3315')
    throw Error('Explicit local QA server only');
if (!process.env.COSMETICS_PLAYWRIGHT_MODULE || !process.env.COSMETICS_BROWSER_PRIVATE)
    throw Error('Private fixture and Playwright module required');
const { chromium } = await import(pathToFileURL(process.env.COSMETICS_PLAYWRIGHT_MODULE).href);
const privateData = JSON.parse(await fs.readFile(process.env.COSMETICS_BROWSER_PRIVATE, 'utf8'));
const output = process.env.COSMETICS_BROWSER_OUTPUT ?? '.qa/cosmetics-browser';
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const results = [], errors = [], frameTitle = 'Лунный хранитель ' + Date.now().toString(36);
async function context(actor, design = 'classic', theme = 'tea', width = 1440) { const c = await browser.newContext({ viewport: { width, height: 1000 } }); await c.addCookies([{ name: 'comic_diary_session', value: privateData.actors[actor].token, url: base }, { name: 'dracoteka-design', value: design, url: base }, { name: 'comic-diary-theme', value: theme, url: base }, { name: 'dracoteka-next-theme', value: theme, url: base }]); return c; }
try {
    const admin = await context(0), p = await admin.newPage();
    p.on('pageerror', e => errors.push({ case: 'admin-actions', message: e.message }));
    await p.goto(base + '/admin/frames');
    await p.getByRole('heading', { name: 'Каталог рамок', exact: true }).waitFor();
    await p.getByLabel('Название', { exact: true }).fill(frameTitle);
    await p.getByLabel('Описание', { exact: true }).fill('Проверка загрузки и выдачи через административный интерфейс');
    await p.locator('input[type=file]').setInputFiles('.qa/cosmetic-upload.png');
    await p.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
    await p.getByRole('status').filter({ hasText: 'Изменения сохранены' }).waitFor();
    const card = p.locator('.reward-grid article').filter({ has: p.getByRole('heading', { name: frameTitle, exact: true }) });
    await card.getByRole('button', { name: 'Опубликовать', exact: true }).click();
    await card.getByText('Опубликована · Владельцев: 0').waitFor();
    const form = p.locator('form').filter({ has: p.getByRole('heading', { name: 'Персональная выдача', exact: true }) });
    await form.getByRole('combobox').selectOption({ label: frameTitle });
    await form.getByLabel('Поиск пользователей').fill('2');
    await form.locator('label').filter({ hasText: / · #2$/ }).locator('input[type=checkbox]').check();
    await form.getByLabel('Причина', { exact: true }).fill('Браузерная приёмка');
    await form.getByRole('button', { name: 'Выдать выбранным пользователям' }).click();
    await card.getByText('Опубликована · Владельцев: 1').waitFor();
    results.push({ case: 'admin-upload-create-publish-search-grant', status: 'PASS' });
    await admin.close();
    const user = await context(1), page = await user.newPage();
    page.on('pageerror', e => errors.push({ case: 'collection-actions', message: e.message }));
    await page.goto(base + '/account/frames');
    const owned = page.locator('.reward-grid article').filter({ has: page.getByRole('heading', { name: frameTitle, exact: true }) });
    await owned.getByRole('button', { name: 'Примерить', exact: true }).click();
    await page.locator('.reward-preview h2').filter({ hasText: 'Лунный хранитель' }).waitFor();
    await owned.getByRole('button', { name: 'Установить', exact: true }).click();
    await owned.getByText('Установлена', { exact: true }).waitFor();
    await page.reload();
    await owned.getByText('Установлена', { exact: true }).waitFor();
    const progressStatus = await page.evaluate(async () => { const add = new FormData(); add.set('intent', 'add-to-library'); add.set('comicId', '1'); const added = await fetch('/api/library/reading-state', { method: 'POST', headers: { Accept: 'application/json' }, body: add }); if (!added.ok)
        return added.status; const f = new FormData(); for (const [k, v] of Object.entries({ intent: 'chapter-reading', comicId: '1', chapterId: '1', action: 'read' }))
        f.set(k, v); return (await fetch('/api/library/reading-state', { method: 'POST', headers: { Accept: 'application/json' }, body: f })).status; });
    assert.equal(progressStatus, 200);
    const dbUrl = new URL(process.env.COSMETICS_BROWSER_DATABASE_URL ?? '');
    if (dbUrl.hostname !== '127.0.0.1' || dbUrl.port !== '55872' || !/^\/cosmetic_rewards_review(?:_[a-f0-9]{8})?$/.test(dbUrl.pathname))
        throw Error('Explicit synthetic database required');
    const db = new pg.Pool({ connectionString: dbUrl.href });
    try {
        assert.ok((await db.query(`SELECT s.id FROM cosmetic_frame_sources s JOIN achievement_definitions d ON d.id::text=s.source_key WHERE s.user_id=2 AND s.kind='ACHIEVEMENT' AND d.title='Первая глава' AND s.revoked_at IS NULL`)).rowCount);
    }
    finally {
        await db.end();
    }
    results.push({ case: 'confirmed-reading-request-grants-achievement-before-profile-sync', status: 'PASS' });
    const security = await page.evaluate(async () => {
        const post = (url, body, origin) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { 'Origin': origin } : {}) }, body: JSON.stringify(body) }).then(r => r.status);
        return { selfGrant: await post('/api/admin/cosmetics/frames', { action: 'grant', id: 1, userIds: [2], requestId: crypto.randomUUID(), reason: 'forbidden' }), forgedFields: await post('/api/account/frames', { action: 'select', frameId: null, revision: 0, userId: 1 }) };
    });
    assert.equal(security.selfGrant, 403);
    assert.equal(security.forgedFields, 400);
    const cross = await user.request.post(base + '/api/account/frames', { headers: { Origin: 'https://foreign.example.invalid' }, data: { action: 'select', frameId: null, revision: 0 } });
    assert.equal(cross.status(), 403);
    results.push({ case: 'preview-equip-reload-security', status: 'PASS', ...security, crossOrigin: cross.status() });
    await user.close();
    const anon = await browser.newContext();
    assert.equal((await anon.request.get(base + '/api/account/frames')).status(), 401);
    await anon.close();
    for (const design of ['classic', 'next'])
        for (const theme of ['tea', 'paper', 'night'])
            for (const width of [390, 1440])
                for (const [actor, route, label] of [[0, '/admin/frames', 'admin'], [1, '/account/frames', 'collection']]) {
                    const c = await context(actor, design, theme, width), p = await c.newPage(), caseErrors = [];
                    p.on('pageerror', e => caseErrors.push(e.message));
                    p.on('response', r => { if (r.status() >= 500)
                        caseErrors.push('HTTP ' + r.status() + ' ' + new URL(r.url()).pathname); });
                    await p.goto(base + route, { waitUntil: 'networkidle' });
                    await p.locator('.reward-grid article').first().waitFor();
                    await p.locator('.user-avatar-frame').first().evaluate(img => img.decode());
                    assert.equal(await p.locator('html').getAttribute('data-design'), design);
                    assert.equal(await p.locator('html').getAttribute('data-theme'), theme);
                    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
                    await p.locator('.user-avatar-frame,.user-avatar-face img').evaluateAll(async (imgs) => { for (const i of imgs)
                        i.loading = 'eager'; await Promise.all(imgs.map(i => i.decode())); });
                    const broken = await p.locator('.user-avatar-frame,.user-avatar-face img').evaluateAll(imgs => imgs.filter(i => !i.complete || !i.naturalWidth).map(i => new URL(i.src).pathname));
                    const filename = label + '-' + design + '-' + theme + '-' + width + '.png';
                    await p.screenshot({ path: path.join(output, filename), fullPage: true, animations: 'disabled' });
                    results.push({ case: label, design, theme, width, overflow, broken, errors: caseErrors, screenshot: filename });
                    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ results, errors }, null, 2));
                    await c.close();
                    assert.equal(overflow, false);
                    assert.deepEqual(broken, []);
                    assert.deepEqual(caseErrors, []);
                }
    const c = await context(0), p2 = await c.newPage();
    await p2.goto(base + '/admin/achievements');
    await p2.getByRole('heading', { name: 'Изображения и награды достижений' }).waitFor();
    await p2.locator('.cosmetic-page').getByRole('combobox').first().selectOption({ label: 'Историческое достижение · PUBLISHED' });
    const panel = p2.locator('.cosmetic-page');
    await panel.locator('input[type=file]').setInputFiles('.qa/cosmetic-upload.png');
    await panel.locator('img.reward-achievement-image').waitFor();
    await panel.getByLabel('Категория', { exact: true }).fill('Читательские вехи');
    await panel.getByLabel('Редкость', { exact: true }).fill('Эпическая');
    await panel.getByRole('button', { name: 'Сохранить оформление и награды', exact: true }).click();
    await panel.getByRole('status').waitFor();
    await panel.locator('img.reward-achievement-image').evaluate(i => i.decode());
    await p2.screenshot({ path: path.join(output, 'achievement-rewards.png'), fullPage: true });
    await c.close();
    assert.deepEqual(errors, []);
    console.log('PASS: real admin/user actions, HTTP authorization, 24 layout/theme cases, screenshots');
}
finally {
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ results, errors }, null, 2));
    await browser.close();
}
