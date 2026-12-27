/** Synthetic local PostgreSQL only. No provider, production DB, VPS or deployment. */
import assert from 'node:assert/strict';
import { test, before, after, mock } from 'node:test';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { Pool, Client } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
const url = process.env.COSMETICS_TEST_DATABASE_URL;
if (!url)
    throw Error('Explicit disposable database required');
const u = new URL(url);
const local = u.hostname === '127.0.0.1' && ['55871', '55872'].includes(u.port) && u.username === 'cosmetics_qa' && /^\/cosmetic_rewards_review(?:_[a-f0-9]{8})?$/.test(u.pathname);
const ci = process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'Flawden/comic-diary' && u.hostname === '127.0.0.1' && u.port === '5432' && u.username === 'comic_diary_ci' && u.pathname === '/comic_diary_release';
if (u.protocol !== 'postgresql:' || (!local && !ci) || u.search || u.hash)
    throw Error('Refused target');
Object.assign(process.env, { DATABASE_URL: url, NODE_ENV: 'test', PERSONAL_SPACE_ENABLED: 'true', ACHIEVEMENTS_ENABLED: 'true' });
const root = mkdtempSync(join(tmpdir(), 'cosmetic-rewards-test-'));
process.env.MEDIA_ROOT = join(root, 'media');
let p = new Pool({ connectionString: url });
const q = (s: string, v: unknown[] = []) => p.query(s, v);
let api: typeof import('../src/modules/cosmetics/service');
let awards: typeof import('../src/modules/achievements/service');
let appearance: typeof import('../src/modules/appearance/service');
let images: typeof import('../src/modules/cosmetics/media');
type Actor = {
    userId: number;
    sessionId: number;
};
let admin: Actor, user: Actor, editor: Actor, beta: number, frame: number, media: string, achievement: number, book: number, chapter: number;
const initialDate = '2026-01-02T03:04:05.000Z';
async function account(role = 'USER'): Promise<Actor> { const uid = (await q("INSERT INTO users(email,display_name,password_hash,role,email_verified_at) VALUES($1,'Синтетический читатель','unused',$2,now()) RETURNING id", ['cosmetic-' + randomUUID() + '@example.invalid', role])).rows[0].id; const sid = (await q("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day') RETURNING id", [uid, randomUUID().replaceAll('-', '').padEnd(64, '0')])).rows[0].id; return { userId: uid, sessionId: sid }; }
async function draft(title = 'Лист чайного дракона') { return api.mutateFrame(admin, { action: 'create', requestId: randomUUID(), title, description: 'Проверяемая награда', mediaId: media }); }
async function publish(id: number) { const f = (await q('SELECT revision FROM cosmetic_frames WHERE id=$1', [id])).rows[0]; return api.mutateFrame(admin, { action: 'publish', id, revision: f.revision }); }
async function grant(fid = frame, target = user.userId, key = randomUUID()) { return api.mutateFrame(admin, { action: 'grant', id: fid, userIds: [target], requestId: key, reason: 'Синтетическая проверка' }); }
async function source(fid = frame, kind = 'MANUAL', target = user.userId) { return (await q('SELECT * FROM cosmetic_frame_sources WHERE frame_id=$1 AND kind=$2 AND user_id=$3 ORDER BY id DESC LIMIT 1', [fid, kind, target])).rows[0]; }
async function revoke(s: {
    id: string;
    frame_id: number;
}) { return api.mutateFrame(admin, { action: 'revoke', id: s.frame_id, sourceId: Number(s.id), reason: 'Явный отзыв' }); }
async function frameSelected(uid = user.userId) { return (await q('SELECT cosmetic_frame_id FROM user_appearance WHERE user_id=$1', [uid])).rows[0]?.cosmetic_frame_id ?? null; }
let historicalEvents: string, historicalDefinition: string, betaHistory: string, beforeVersions: string;
let achievementImage:string;
before(async () => {
    if (ci) {
        const name = 'cosmetic_rewards_review_' + randomUUID().replaceAll('-', '');
        await p.query('CREATE DATABASE "' + name + '"');
        await p.end();
        u.pathname = '/' + name;
        process.env.DATABASE_URL = u.href;
        p = new Pool({ connectionString: u.href });
    }
    const count = await q("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'");
    if (count.rows[0].n !== 0)
        throw Error('Use a NEW disposable database');
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')), folder = join(root, 'upgrade');
    mkdirSync(join(folder, 'meta'), { recursive: true });
    const old = { ...journal, entries: journal.entries.filter((e: {
            idx: number;
        }) => e.idx < 71) };
    writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify(old));
    for (const e of old.entries)
        copyFileSync('drizzle/' + e.tag + '.sql', join(folder, e.tag + '.sql'));
    await migrate(drizzle(p), { migrationsFolder: folder });
    admin = await account('ADMIN');
    user = await account();
    editor = await account('EDITOR');
    beta = (await account()).userId;
    await q("INSERT INTO user_appearance(user_id,beta_participant,beta_frame_granted,selected_frame,revision) VALUES($1,true,true,'beta_dragon_2026',7)", [beta]);
    await q('INSERT INTO user_appearance_events(actor_user_id,target_user_id,beta_participant,beta_frame_granted,created_at) VALUES($1,$2,true,true,$3)', [admin.userId, beta, initialDate]);
    betaHistory = JSON.stringify((await q('SELECT * FROM user_appearance_events ORDER BY id')).rows);
    achievement = (await q("INSERT INTO achievement_definitions(request_id,title,description,icon,rule,threshold,state) VALUES($1,'Историческое достижение','Проверка сохранности','star','MANUAL',1,'PUBLISHED') RETURNING id", [randomUUID()])).rows[0].id;
    await q("INSERT INTO achievement_grants(user_id,achievement_id,origin,earned_at,reason) VALUES($1,$2,'MANUAL',$3,'Историческая причина')", [user.userId, achievement, initialDate]);
    await q("INSERT INTO achievement_events(achievement_id,actor_user_id,target_user_id,action,reason) VALUES($1,$2,$3,'MANUAL_GRANTED','Историческая причина')", [achievement, admin.userId, user.userId]);
    historicalEvents = JSON.stringify((await q('SELECT * FROM achievement_events ORDER BY id')).rows);
    historicalDefinition = JSON.stringify((await q('SELECT * FROM achievement_definitions WHERE id=$1', [achievement])).rows);
    const stage72=join(root,'upgrade72');mkdirSync(join(stage72,'meta'),{recursive:true});
    const journal72={...journal,entries:journal.entries.filter((e:{idx:number})=>e.idx<73)};
    writeFileSync(join(stage72,'meta/_journal.json'),JSON.stringify(journal72));
    for(const e of journal72.entries)copyFileSync('drizzle/'+e.tag+'.sql',join(stage72,e.tag+'.sql'));
    await migrate(drizzle(p),{migrationsFolder:stage72});
    beforeVersions=JSON.stringify((await q('SELECT * FROM cosmetic_frames ORDER BY id')).rows);
    await migrate(drizzle(p), { migrationsFolder: 'drizzle' });
    await migrate(drizzle(p), { migrationsFolder: 'drizzle' });
    api = await import('../src/modules/cosmetics/service');
    awards = await import('../src/modules/achievements/service');
    appearance = await import('../src/modules/appearance/service');
    images = await import('../src/modules/cosmetics/media');
    const svg = Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="116" fill="none" stroke="#b58e50" stroke-width="18"/></svg>');
    const png = await sharp(svg).png().toBuffer();
    media = (await images.uploadReward(admin, 'FRAME', png, 'image/png')).id;
    frame = (await draft()).id;
    await publish(frame);
    book = (await q("INSERT INTO comics(slug,title) VALUES($1,'Синтетическая история') RETURNING id", ['cosmetics-' + randomUUID()])).rows[0].id;
    chapter = (await q("INSERT INTO chapters(comic_id,display_code,sort_order,status) VALUES($1,'1',1,'RELEASED') RETURNING id", [book])).rows[0].id;
    console.log('TEST_DATABASE_MAJOR', (await q("SELECT current_setting('server_version_num')::int/10000 AS n")).rows[0].n);
});
after(async () => { await p.end(); const { pool } = await import('../src/db'); await pool.end(); });
test('0073 upgrades 0072 without changing frame rows or grants; baseline versions are seeded once',async()=>{
    assert.equal(JSON.stringify((await q('SELECT * FROM cosmetic_frames WHERE legacy_key IS NOT NULL ORDER BY id')).rows),beforeVersions);
    const rows=(await q('SELECT v.* FROM cosmetic_frame_versions v JOIN cosmetic_frames f ON f.id=v.frame_id WHERE f.legacy_key IS NOT NULL')).rows;
    assert.equal(rows.length,1);assert.equal(rows[0].operation,'BASELINE');assert.equal(rows[0].actor_user_id,null);
    assert.equal(rows[0].title,(await q('SELECT title FROM cosmetic_frames WHERE id=$1',[rows[0].frame_id])).rows[0].title);
});
test('additive beta migration preserves holders, selection, participation and all historical achievement data', async () => {
    const r = (await q('SELECT * FROM user_appearance WHERE user_id=$1', [beta])).rows[0];
    assert.ok(Object.hasOwn(r, 'cosmetic_frame_id'));
    assert.equal(r.beta_participant, true);
    assert.equal(r.beta_frame_granted, true);
    assert.equal(r.selected_frame, 'beta_dragon_2026');
    assert.ok(r.cosmetic_frame_id);
    assert.equal((await source(r.cosmetic_frame_id, 'LEGACY', beta)).revoked_at, null);
    assert.equal((await source(r.cosmetic_frame_id, 'LEGACY', beta)).granted_at.toISOString(), initialDate);
    assert.equal(r.revision, 7);
    assert.equal(JSON.stringify((await q('SELECT * FROM user_appearance_events ORDER BY id')).rows), betaHistory);
    assert.equal(JSON.stringify((await q('SELECT * FROM achievement_events ORDER BY id')).rows), historicalEvents);
    assert.equal(JSON.stringify((await q('SELECT * FROM achievement_definitions WHERE id=$1', [achievement])).rows), historicalDefinition);
    assert.equal((await q('SELECT earned_at FROM achievement_grants WHERE achievement_id=$1', [achievement])).rows[0].earned_at.toISOString(), initialDate);
    const n = (await q('SELECT count(*) FROM cosmetic_frame_sources')).rows[0].count;
    await migrate(drizzle(p), { migrationsFolder: 'drizzle' });
    assert.equal((await q('SELECT count(*) FROM cosmetic_frame_sources')).rows[0].count, n);
});
test('admin-only writes, self-grant forgery, invalid/stale sessions and draft asset authorization', async () => {
    for (const actor of [user, editor, { ...admin, sessionId: 0 }])
        await assert.rejects(() => api.mutateFrame(actor, { action: 'grant', id: frame, userIds: [actor.userId], requestId: randomUUID(), reason: 'forbidden' }));
    await assert.rejects(() => api.selectFrame(user, frame, 0), /frame_unavailable/);
    const d = await draft('Черновая рамка');
    assert.equal(await images.readReward(media + '.webp', false) !== null, true); // same media is also published
    const isolated = await images.uploadReward(admin, 'ACHIEVEMENT', await sharp({ create: { width: 64, height: 64, channels: 3, background: 'red' } }).png().toBuffer(), 'image/png');
    achievementImage=isolated.id;
    assert.equal(await images.readReward(isolated.id + '.webp'), null);
    assert.ok(await images.readReward(isolated.id + '.webp', true));
    assert.ok(d.id);
});
test('image content, dimensions, transparency, animation, MIME, size and path checks', async () => {
    const solid = await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } } }).png().toBuffer();
    await assert.rejects(() => images.normalizeReward(solid, 'FRAME', 'image/png'), /invalid_image/);
    await assert.rejects(() => images.normalizeReward(Buffer.from('<svg/>'), 'FRAME', 'image/png'), /invalid_image/);
    await assert.rejects(() => images.normalizeReward(solid, 'ACHIEVEMENT', 'image/webp'), /invalid_image/);
    await assert.rejects(() => images.normalizeReward(Buffer.alloc(5242881), 'FRAME', 'image/png'), /image_too_large/);
    const tiny = await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 0.5 } } }).png().toBuffer();
    await assert.rejects(() => images.normalizeReward(tiny, 'FRAME', 'image/png'));
    assert.equal(await images.readReward('../secret.webp', true), null);
});
test('create replay, stale revision, frame format errors and malformed metadata fail closed', async () => {
    const key = randomUUID(), input = { action: 'create', requestId: key, title: 'Идемпотентный черновик', description: 'Одна операция', mediaId: media };
    const created = await api.mutateFrame(admin, input);
    assert.equal((await api.mutateFrame(admin, input)).id, created.id);
    await assert.rejects(() => api.mutateFrame(admin, { ...input, title: 'Другие данные' }), /idempotency_conflict/);
    await assert.rejects(() => api.mutateFrame(admin, { action: 'publish', id: created.id, revision: 0 }), /frame_changed/);
    await assert.rejects(() => api.saveAchievementCosmetics(admin, { id: achievement, revision: 0, imageId: null, category: 'x', rarity: 'x', frameIds: [frame], sql: 'SELECT 1' }), /invalid_request/);
    const pixels = Buffer.alloc(64 * 128 * 4, 128);
    pixels.fill(240, 64 * 64 * 4);
    const animated = await sharp(pixels, { raw: { width: 64, height: 128, channels: 4, pageHeight: 64 } }).webp({ loop: 0 }).toBuffer();
    assert.equal((await sharp(animated).metadata()).pages, 2);
    await assert.rejects(() => images.normalizeReward(animated, 'FRAME', 'image/webp'), /invalid_image/);
});
test('personal/multiuser issuance is concurrent-idempotent, audited and never auto-equips', async () => {
    const key = randomUUID(), input = { action: 'grant', id: frame, userIds: [user.userId, editor.userId], requestId: key, reason: 'Массовая выдача' };
    await Promise.all(Array.from({ length: 6 }, () => api.mutateFrame(admin, input)));
    assert.equal((await q("SELECT count(*)::int AS n FROM cosmetic_frame_sources WHERE frame_id=$1 AND kind='MANUAL' AND source_key=$2", [frame, key])).rows[0].n, 2);
    assert.equal(await frameSelected(), null);
    assert.equal((await api.listFrames(admin, true)).frames.find(f => f.id === frame)?.owners, 2);
});
test('multiple independent sources, selected-source revoke, last-source reset and explicit restore', async () => {
    const fid = (await draft('Независимые источники')).id;
    await publish(fid);
    await grant(fid);
    const manual = await source(fid);
    await api.mutateFrame(admin, { action: 'public', id: fid, revision: 2, enabled: true });
    await api.selectFrame(user, fid, 0);
    await revoke(manual);
    assert.equal(await frameSelected(), fid);
    const pub = await source(fid, 'PUBLIC');
    await revoke(pub);
    assert.equal(await frameSelected(), null);
    const rev = (await appearance.ownAppearance(user.userId)).revision;
    await assert.rejects(() => api.selectFrame(user, fid, rev));
    await assert.rejects(() => api.claimPublic(user, fid), /explicitly_revoked/);
    await api.mutateFrame(admin, { action: 'restore', id: fid, sourceId: Number(manual.id), reason: 'Явное восстановление' });
    assert.equal(await frameSelected(), null);
    await api.selectFrame(user, fid, rev);
    assert.equal(await frameSelected(), fid);
});
test('public grant reaches existing/future users; stop/archive retain owners and explicit recall is separate', async () => {
    const fid = (await draft('Общая награда')).id;
    await publish(fid);
    await api.mutateFrame(admin, { action: 'public', id: fid, revision: 2, enabled: true });
    const newcomer = await account();
    assert.ok(await source(fid, 'PUBLIC', newcomer.userId));
    await api.mutateFrame(admin, { action: 'public', id: fid, revision: 3, enabled: false });
    const later = await account();
    assert.equal(await source(fid, 'PUBLIC', later.userId), undefined);
    assert.equal((await source(fid, 'PUBLIC', newcomer.userId)).revoked_at, null);
    await api.mutateFrame(admin, { action: 'archive', id: fid, revision: 4 });
    assert.equal((await source(fid, 'PUBLIC', newcomer.userId)).revoked_at, null);
    await grant(frame, newcomer.userId);
    await api.mutateFrame(admin, { action: 'recall-public', id: fid, reason: 'Отзыв кампании' });
    assert.ok((await source(fid, 'PUBLIC', newcomer.userId)).revoked_at);
    assert.equal((await source(frame, 'MANUAL', newcomer.userId)).revoked_at, null);
});
test('historical achievement holders receive new rewards without date/history changes or revoked-right resurrection', async () => {
    const fid = (await draft('За историческое достижение')).id;
    await publish(fid);
    await api.saveAchievementCosmetics(admin, { id: achievement, revision: 0, imageId: null, category: 'Чтение', rarity: 'Редкая', frameIds: [fid, frame] });
    let s = await source(fid, 'ACHIEVEMENT');
    assert.ok(s);
    assert.equal(s.revoked_at, null);
    assert.equal((await q('SELECT earned_at FROM achievement_grants WHERE achievement_id=$1', [achievement])).rows[0].earned_at.toISOString(), initialDate);
    assert.equal(JSON.stringify((await q("SELECT * FROM achievement_events WHERE action='MANUAL_GRANTED' ORDER BY id")).rows), historicalEvents);
    await revoke(s);
    await api.saveAchievementCosmetics(admin, { id: achievement, revision: 1, imageId: achievementImage, category: 'Чтение', rarity: 'Редкая', frameIds: [fid, frame] });
    s = await source(fid, 'ACHIEVEMENT');
    assert.ok(s.revoked_at);
    await awards.mutateAchievement(admin, { action: 'revoke', id: achievement, userId: user.userId, reason: 'Явный отзыв достижения' });
    assert.ok((await source(frame, 'ACHIEVEMENT')).revoked_at);
    assert.equal((await source(frame, 'MANUAL')).revoked_at, null);
    await awards.mutateAchievement(admin, { action: 'grant', id: achievement, userId: user.userId, reason: 'Явное восстановление достижения' });
    assert.ok((await source(fid, 'ACHIEVEMENT')).revoked_at);
});
test('confirmed progress queues automatic rewards; rollback and repeat never grant or duplicate', async () => {
    const a = await awards.mutateAchievement(admin, { action: 'create', requestId: randomUUID(), definition: { title: 'Первая глава', description: 'Автоматически', icon: 'book', rule: 'CHAPTERS', threshold: 1, comic_id: null } });
    await awards.mutateAchievement(admin, { action: 'publish', id: a.id, revision: a.revision });
    const fid = (await draft('Первая глава: рамка')).id;
    await publish(fid);
    await api.saveAchievementCosmetics(admin, { id: a.id, revision: 0, imageId: null, category: 'Чтение', rarity: 'Обычная', frameIds: [fid] });
    const c = await p.connect();
    try {
        await c.query('BEGIN');
        await c.query('INSERT INTO user_chapter_reads(user_id,chapter_id) VALUES($1,$2)', [editor.userId, chapter]);
        await c.query('ROLLBACK');
    }
    finally {
        c.release();
    }
    await awards.processProgressRewards(editor.userId);
    assert.equal(await source(fid, 'ACHIEVEMENT', editor.userId), undefined);
    await q('INSERT INTO user_chapter_reads(user_id,chapter_id) VALUES($1,$2)', [editor.userId, chapter]);
    await awards.processProgressRewards(editor.userId);
    assert.equal((await source(fid, 'ACHIEVEMENT', editor.userId)).revoked_at, null);
    await Promise.all([awards.processProgressRewards(editor.userId), awards.syncAchievements(editor)]);
    assert.equal((await q('SELECT count(*)::int n FROM cosmetic_frame_sources WHERE user_id=$1 AND frame_id=$2', [editor.userId, fid])).rows[0].n, 1);
    await q('DELETE FROM user_chapter_reads WHERE user_id=$1 AND chapter_id=$2', [editor.userId, chapter]);
    await awards.processProgressRewards(editor.userId);
    assert.equal((await source(fid, 'ACHIEVEMENT', editor.userId)).revoked_at, null);
});
test('reward failures retain durable retry after committed progress; retry later succeeds', async () => {
    const a = await account();
    await q('INSERT INTO user_chapter_reads(user_id,chapter_id) VALUES($1,$2)', [a.userId, chapter]);
    await q(`CREATE FUNCTION cosmetic_test_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id=` + a.userId + ` THEN RAISE EXCEPTION 'synthetic reward failure';END IF;RETURN NEW;END $$`);
    await q('CREATE TRIGGER cosmetic_test_fail BEFORE INSERT ON achievement_grants FOR EACH ROW EXECUTE FUNCTION cosmetic_test_failure()');
    try {
        await awards.processProgressRewards(a.userId);
        assert.equal((await q('SELECT count(*)::int n FROM cosmetic_progress_queue WHERE user_id=$1', [a.userId])).rows[0].n, 1);
        assert.equal((await q('SELECT count(*)::int n FROM user_chapter_reads WHERE user_id=$1', [a.userId])).rows[0].n, 1);
    }
    finally {
        await q('DROP TRIGGER cosmetic_test_fail ON achievement_grants');
        await q('DROP FUNCTION cosmetic_test_failure()');
    }
    await awards.processProgressRewards(a.userId);
    assert.equal((await q('SELECT count(*)::int n FROM cosmetic_progress_queue WHERE user_id=$1', [a.userId])).rows[0].n, 0);
    assert.ok((await q('SELECT * FROM achievement_grants WHERE user_id=$1', [a.userId])).rowCount);
});
test('a concurrent progress commit between facts and definition evaluation cannot lose its queued reward', async () => {
    const a = await account(), blocker = await p.connect();
    let sync: ReturnType<typeof awards.syncAchievements> | undefined;
    try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT id FROM achievement_definitions WHERE id=$1 FOR UPDATE', [achievement]);
        sync = awards.syncAchievements(a);
        let waiting = false;
        for (let i = 0; i < 100; i++) {
            const n = (await q("SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT * FROM achievement_definitions WHERE state=%'")).rows[0].n;
            if (n) {
                waiting = true;
                break;
            }
            await new Promise(r => setTimeout(r, 10));
        }
        assert.equal(waiting, true);
        await q('INSERT INTO user_chapter_reads(user_id,chapter_id) VALUES($1,$2)', [a.userId, chapter]);
        await blocker.query('COMMIT');
        await sync;
        const automatic = (await q("SELECT id FROM achievement_definitions WHERE title='Первая глава'")).rows[0].id;
        assert.equal((await q('SELECT count(*)::int n FROM achievement_grants WHERE user_id=$1 AND achievement_id=$2 AND revoked_at IS NULL', [a.userId, automatic])).rows[0].n, 1);
    }
    finally {
        await blocker.query('ROLLBACK');
        blocker.release();
        if (sync)
            await sync;
    }
});
test('reader cursor no-op reward processing never waits for the account authority lock',async()=>{
 const a=await account(),blocker=await p.connect(),{ACCOUNT_AUTHORITY_ADVISORY_LOCK}=await import('../src/modules/auth/account-administration');let pending:Promise<void>|undefined;let timer:ReturnType<typeof setTimeout>|undefined;
 try{await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock($1)',[ACCOUNT_AUTHORITY_ADVISORY_LOCK]);pending=awards.processProgressRewards(a.userId);await Promise.race([pending,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Empty queue acquired authority lock')),500);})]);}finally{clearTimeout(timer);await blocker.query('ROLLBACK');blocker.release();if(pending)await pending;}
});
test('selection races with last-source revocation leave no unauthorized frame', async () => {
    const actor = await account(), fid = (await draft('Гонка')).id;
    await publish(fid);
    await grant(fid, actor.userId);
    const s = await source(fid, 'MANUAL', actor.userId);
    const result = await Promise.allSettled([api.selectFrame(actor, fid, 0), revoke(s)]);
    assert.ok(result.some(r => r.status === 'fulfilled'));
    assert.equal(await frameSelected(actor.userId), null);
});
test('beta compatibility and generic public projections include active frame without linking access rights', async () => {
    const betaFrame = (await q("SELECT id FROM cosmetic_frames WHERE legacy_key='beta_dragon_2026'")).rows[0].id;
    const independent=await account();await grant(betaFrame,independent.userId);await api.selectFrame(independent,betaFrame,0);const independentAppearance=await appearance.ownAppearance(independent.userId);assert.equal(independentAppearance.betaParticipant,false);assert.equal(independentAppearance.betaFrameGranted,false);assert.match(independentAppearance.frameUrl!,/beta-dragon/);
    await grant(betaFrame, beta);
    const legacy = await source(betaFrame, 'LEGACY', beta);
    await revoke(legacy);
    assert.equal(await frameSelected(beta), betaFrame);
    const legacyUser=await account();await appearance.setBetaAccess(admin,legacyUser.userId,true,true,0);await q("UPDATE user_appearance SET selected_frame='beta_dragon_2026' WHERE user_id=$1",[legacyUser.userId]);await revoke(await source(betaFrame,'LEGACY',legacyUser.userId));assert.equal((await q('SELECT selected_frame FROM user_appearance WHERE user_id=$1',[legacyUser.userId])).rows[0].selected_frame,null);await assert.rejects(()=>q("UPDATE user_appearance SET selected_frame='beta_dragon_2026' WHERE user_id=$1",[legacyUser.userId]));
    const projection = await appearance.getPublicAppearances([beta]);
    assert.match(projection.get(beta)!.frameUrl!, /beta-dragon/);
    assert.equal((await q('SELECT beta_participant FROM user_appearance WHERE user_id=$1', [beta])).rows[0].beta_participant, true);
    const selected = (await q('SELECT cosmetic_frame_id FROM user_appearance WHERE user_id=$1', [user.userId])).rows[0].cosmetic_frame_id;
    assert.ok(selected);
    assert.match((await appearance.getPublicAppearances([user.userId])).get(user.userId)!.frameUrl!, /^\/media\/rewards\//);
});
test('soft and hard account deletion removes entitlements and selection, keeps anonymizable audit', async () => {
    const a = await account();
    await grant(frame, a.userId);
    await api.selectFrame(a, frame, 0);
    await q("UPDATE users SET deleted_at=now(),is_active=false,password_hash=NULL,role='USER',display_name='Удалённый пользователь',email_verified_at=NULL,email='deleted-'||id||'@account.invalid' WHERE id=$1", [a.userId]);
    assert.equal(await source(frame, 'MANUAL', a.userId), undefined);
    assert.equal(await frameSelected(a.userId), null);
    assert.equal((await appearance.getPublicAppearances([a.userId])).get(a.userId)!.frameUrl, null);
    const b = await account();
    await grant(frame, b.userId);
    await q('DELETE FROM users WHERE id=$1', [b.userId]);
    assert.equal(await source(frame, 'MANUAL', b.userId), undefined);
});
test('public stop serializes with a registering user and archived beta rejects new legacy grants', async () => {
    const fid = (await draft('Остановка при регистрации')).id;
    await publish(fid);
    await api.mutateFrame(admin, { action: 'public', id: fid, revision: 2, enabled: true });
    const c = await p.connect();
    let uid: number;
    let stopped = false;
    let stop: Promise<unknown> | undefined;
    try {
        await c.query('BEGIN');
        uid = (await c.query("INSERT INTO users(email,password_hash) VALUES($1,'unused') RETURNING id", ['racing-' + randomUUID() + '@example.invalid'])).rows[0].id;
        stop = api.mutateFrame(admin, { action: 'public', id: fid, revision: 3, enabled: false }).then(r => { stopped = true; return r; });
        await new Promise(r => setTimeout(r, 30));
        assert.equal(stopped, false);
        await c.query('COMMIT');
        await stop;
        assert.ok(await source(fid, 'PUBLIC', uid));
    }
    catch (e) {
        await c.query('ROLLBACK');
        throw e;
    }
    finally {
        c.release();
    }
    const later = await account();
    assert.equal(await source(fid, 'PUBLIC', later.userId), undefined);
    const betaFrame = (await q("SELECT id,revision FROM cosmetic_frames WHERE legacy_key='beta_dragon_2026'")).rows[0];
    await api.mutateFrame(admin, { action: 'archive', id: betaFrame.id, revision: betaFrame.revision });
    const a = await account();
    await assert.rejects(() => appearance.setBetaAccess(admin, a.userId, true, true, 0), /published_required/);
    assert.equal(await source(betaFrame.id, 'LEGACY', a.userId), undefined);
    assert.equal(await frameSelected(beta), betaFrame.id);
    await assert.rejects(() => q("INSERT INTO cosmetic_frame_sources(user_id,frame_id,kind,source_key) VALUES($1,$2,'MANUAL','forbidden')", [a.userId, betaFrame.id]));
});
test('catalogue and complete history paginate without losing older awards or audit entries', async () => {
    for (let i = 0; i < 25; i++) {
        const f = await draft('Страничная награда ' + String(i).padStart(2, '0'));
        await publish(f.id);
    }
    const first = await api.listFrames(admin, true), second = await api.listFrames(admin, true, '', '', 2);
    assert.equal(first.frames.length, 24);
    assert.equal(second.total, first.total);
    assert.ok(second.frames.length);
    assert.equal(new Set([...first.frames, ...second.frames].map(f => f.id)).size, first.total);
    const found = await api.listFrames(admin, true, 'Страничная награда 00');
    assert.equal(found.frames.length, 1);
    const owned = await api.listFrames(user, false, '', '', 1, 'owned');
    assert.ok(owned.frames.every(f => f.owned));
    assert.ok(owned.frames.some(f => f.id === frame));
    assert.equal((await api.listFrames(admin, true, '', '', 100)).total, first.total);
    for (let i = 0; i < 55; i++)
        await grant(frame, user.userId);
    const history = await api.frameHistory(admin, frame);
    assert.equal(history.sources.length, 50);
    assert.ok(history.nextSource);
    assert.ok(history.nextEvent);
    const older = await api.frameHistory(admin, frame, Number(history.nextSource), Number(history.nextEvent));
    assert.ok(older.sources.length);
    assert.ok(older.events.length);
    assert.ok(older.sources.every(s => Number(s.id) < Number(history.nextSource)));
    await assert.rejects(() => api.frameHistory(user, frame), /forbidden/);
});

test('private notes are draft-compatible, revision guarded and never exposed to readers', async () => {
    const requestId=randomUUID(), note='PRIVATE_UX02_SENTINEL\nВнутренняя заметка';
    const created=await api.mutateFrame(admin,{action:'create',requestId,title:'Примечание UX02',description:'Публичное описание',mediaId:media,adminNote:note});
    assert.equal((await api.mutateFrame(admin,{action:'create',requestId,title:'Примечание UX02',description:'Публичное описание',mediaId:media,adminNote:note})).id,created.id);
    await publish(created.id);
    const details=await api.adminFrameDetails(admin,created.id);
    assert.equal(details.admin_note,note);
    await api.mutateFrame(admin,{action:'notes',id:created.id,revision:details.revision,adminNote:note+' 2'});
    await assert.rejects(()=>api.mutateFrame(admin,{action:'notes',id:created.id,revision:details.revision,adminNote:'stale'}));
    await assert.rejects(()=>api.mutateFrame(user,{action:'notes',id:created.id,revision:details.revision+1,adminNote:'forged'}),/forbidden/);
    const publicRows=await api.listFrames(user,false,'Примечание UX02');
    assert.ok(!JSON.stringify(publicRows).includes('PRIVATE_UX02_SENTINEL'));
    assert.ok(publicRows.frames.every(f=>!Object.hasOwn(f,'admin_note')));
});
test('frame-first achievement links preserve metadata, sources and explicit revocations',async()=>{
    const fid=(await draft('Связи UX02')).id;await publish(fid);
    const who=await account(), aid=(await awards.mutateAchievement(admin,{action:'create',requestId:randomUUID(),definition:{title:'Существующее UX02',description:'Проверка',icon:'book',rule:'MANUAL',threshold:1,comic_id:null}})).id;
    await awards.mutateAchievement(admin,{action:'publish',id:aid,revision:(await q('SELECT revision FROM achievement_definitions WHERE id=$1',[aid])).rows[0].revision});
    await awards.mutateAchievement(admin,{action:'grant',id:aid,userId:who.userId,reason:'До привязки'});
    const earned=(await q('SELECT earned_at FROM achievement_grants WHERE user_id=$1 AND achievement_id=$2',[who.userId,aid])).rows[0].earned_at;
    let rev=(await api.adminFrameDetails(admin,fid)).revision;
    const linked=await api.saveFrameAchievements(admin,{id:fid,revision:rev,achievementIds:[aid,achievement]});rev=linked.revision;
    assert.equal((await source(fid,'ACHIEVEMENT',who.userId)).revoked_at,null);
    assert.equal((await api.saveFrameAchievements(admin,{id:fid,revision:rev,achievementIds:[aid,achievement,aid]})).revision,rev);
    await assert.rejects(()=>api.saveFrameAchievements(user,{id:fid,revision:rev,achievementIds:[]}),/forbidden/);
    await revoke(await source(fid,'ACHIEVEMENT',who.userId));
    let r=await api.saveFrameAchievements(admin,{id:fid,revision:rev,achievementIds:[achievement]});
    r=await api.saveFrameAchievements(admin,{id:fid,revision:r.revision,achievementIds:[aid,achievement]});
    assert.ok((await source(fid,'ACHIEVEMENT',who.userId)).revoked_at);
    const next=await account();await awards.mutateAchievement(admin,{action:'grant',id:aid,userId:next.userId,reason:'После привязки'});
    assert.equal((await source(fid,'ACHIEVEMENT',next.userId)).revoked_at,null);
    const race=await Promise.allSettled([api.saveFrameAchievements(admin,{id:fid,revision:r.revision,achievementIds:[]}),api.saveFrameAchievements(admin,{id:fid,revision:r.revision,achievementIds:[aid]})]);
    assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
    assert.equal((await source(fid,'ACHIEVEMENT',next.userId)).revoked_at,null);
    await awards.mutateAchievement(admin,{action:'revoke',id:aid,userId:next.userId,reason:'Отзыв после отвязки'});
    assert.ok((await source(fid,'ACHIEVEMENT',next.userId)).revoked_at);
    assert.equal((await q('SELECT earned_at FROM achievement_grants WHERE user_id=$1 AND achievement_id=$2',[who.userId,aid])).rows[0].earned_at.toISOString(),earned.toISOString());
});
test('bulk personal revoke preserves independent public rights and clears selection only at final loss',async()=>{
    const fid=(await draft('Массовый отзыв UX02')).id;await publish(fid);
    const a=await account(),b=await account();
    await api.mutateFrame(admin,{action:'grant',id:fid,userIds:[a.userId,b.userId],requestId:randomUUID(),reason:'Выдача двум'});
    let rev=(await api.adminFrameDetails(admin,fid)).revision;
    await api.mutateFrame(admin,{action:'public',id:fid,revision:rev,enabled:true});
    const appearanceRev=(await appearance.ownAppearance(a.userId)).revision;await api.selectFrame(a,fid,appearanceRev);
    await api.mutateFrame(admin,{action:'revoke-personal',id:fid,userIds:[a.userId,b.userId],reason:'Отзыв персональных'});
    await api.mutateFrame(admin,{action:'revoke-personal',id:fid,userIds:[a.userId,b.userId],reason:'Повтор'});
    assert.ok((await source(fid,'MANUAL',a.userId)).revoked_at);assert.equal(await frameSelected(a.userId),fid);
    rev=(await api.adminFrameDetails(admin,fid)).revision;await api.mutateFrame(admin,{action:'public',id:fid,revision:rev,enabled:false});
    assert.equal(await frameSelected(a.userId),fid);
    await revoke(await source(fid,'PUBLIC',a.userId));assert.equal(await frameSelected(a.userId),null);
});
test('paged user selection survives searches; query count is bounded independently of result size',async()=>{
    const targets=[];for(let i=0;i<27;i++){const a=await account();targets.push(a.userId);await q('UPDATE users SET display_name=$2 WHERE id=$1',[a.userId,'UX02 Пагинация '+String(i).padStart(2,'0')]);}
    await grant(frame,targets[0]);
    let count=0;
    const spy=mock.method(Client.prototype,'query',new Proxy(Client.prototype.query,{apply(t,self,args){count++;return Reflect.apply(t,self,args);}}));
    try{
        count=0;const one=await api.pagedFrameUsers(admin,String(targets[0]),1,frame,[targets[26]]);const small=count;
        count=0;const many=await api.pagedFrameUsers(admin,'UX02 Пагинация',1,frame,[targets[26]]);const large=count;
        assert.equal(many.users.length,25);assert.equal(many.pages,2);assert.equal(many.selected[0].id,targets[26]);
        assert.equal(one.users[0].manual_owned,true);assert.equal(large,small);assert.ok(large<=12);
        const second=await api.pagedFrameUsers(admin,'UX02 Пагинация',2,frame,[targets[0]]);assert.equal(second.users.length,2);assert.equal(second.selected[0].id,targets[0]);
        await assert.rejects(()=>api.pagedFrameUsers(user,'',1,frame),/forbidden/);
        count=0;await api.frameAchievementOptions(admin,frame,'');const links=count;assert.ok(links<=12);
    }finally{spy.mock.restore();}
});


test('frame and achievement editors reject each other stale snapshots without losing decoration metadata',async()=>{
    const fid=(await draft('Два редактора UX02')).id;await publish(fid);
    const aid=(await q("INSERT INTO achievement_definitions(request_id,title,description,icon,rule,threshold,state) VALUES($1,'Редакторы UX02','Проверка','book','MANUAL',1,'PUBLISHED') RETURNING id",[randomUUID()])).rows[0].id;
    await api.saveAchievementCosmetics(admin,{id:aid,revision:0,imageId:achievementImage,category:'Сохранить категорию',rarity:'Особая',frameIds:[fid]});
    const old=(await q('SELECT * FROM achievement_cosmetics WHERE achievement_id=$1',[aid])).rows[0];
    const f=await api.adminFrameDetails(admin,fid);
    await api.saveFrameAchievements(admin,{id:fid,revision:f.revision,achievementIds:[]});
    await assert.rejects(()=>api.saveAchievementCosmetics(admin,{id:aid,revision:old.revision,imageId:null,category:'stale',rarity:'stale',frameIds:[]}),/definition_changed/);
    const fresh=(await q('SELECT * FROM achievement_cosmetics WHERE achievement_id=$1',[aid])).rows[0];
    assert.equal(fresh.image_id,old.image_id);assert.equal(fresh.category,old.category);assert.equal(fresh.rarity,old.rarity);
    const snapshot=await api.adminFrameDetails(admin,fid);
    await api.saveAchievementCosmetics(admin,{id:aid,revision:fresh.revision,imageId:fresh.image_id,category:fresh.category,rarity:fresh.rarity,frameIds:[fid]});
    await assert.rejects(()=>api.saveFrameAchievements(admin,{id:fid,revision:snapshot.revision,achievementIds:[]}),/frame_changed/);
    assert.deepEqual((await api.frameAchievementOptions(admin,fid)).selected.map(a=>a.id),[aid]);
});


let versionedFrame:number,originalVersion:number,originalImage:string,replacementImage:string;
async function designImage(color:string){return (await images.uploadReward(admin,'FRAME',await sharp(Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="116" fill="none" stroke="'+color+'" stroke-width="18"/></svg>')).png().toBuffer(),'image/png')).id;}
async function editDesign(id:number,updates:Record<string,unknown>={}){const f=await api.adminFrameDetails(admin,id);return api.mutateFrame(admin,{action:'edit-design',id,revision:f.revision,title:f.title+' изменена',description:'Новый публичный текст',mediaId:f.media_id,reason:'Проверяемое изменение',confirmed:true,...updates});}
test('published design edit keeps identity, ownership dates, links, selection and refreshes wearer image',async()=>{
    const fid=(await draft('Версионная UX02')).id;versionedFrame=fid;await publish(fid);
    await grant(fid);await api.saveFrameAchievements(admin,{id:fid,revision:(await api.adminFrameDetails(admin,fid)).revision,achievementIds:[achievement]});
    await api.selectFrame(user,fid,(await appearance.ownAppearance(user.userId)).revision);
    const second=await account();await grant(fid,second.userId);await api.selectFrame(second,fid,(await appearance.ownAppearance(second.userId)).revision);
    const before=(await q('SELECT * FROM cosmetic_frames WHERE id=$1',[fid])).rows[0];originalVersion=before.revision;originalImage=before.media_id;
    const rights=(await q('SELECT * FROM cosmetic_frame_sources WHERE frame_id=$1 ORDER BY id',[fid])).rows,links=(await q('SELECT * FROM achievement_frame_rewards WHERE frame_id=$1',[fid])).rows,selection=(await q('SELECT * FROM user_appearance WHERE user_id=$1',[user.userId])).rows;
    replacementImage=await designImage('#285e73');const updated=await editDesign(fid,{mediaId:replacementImage});
    assert.equal(updated.id,fid);assert.equal(updated.revision,before.revision+1);
    assert.deepEqual((await q('SELECT * FROM cosmetic_frame_sources WHERE frame_id=$1 ORDER BY id',[fid])).rows,rights);
    assert.deepEqual((await q('SELECT * FROM achievement_frame_rewards WHERE frame_id=$1',[fid])).rows,links);
    assert.deepEqual((await q('SELECT * FROM user_appearance WHERE user_id=$1',[user.userId])).rows,selection);
    assert.equal((await appearance.ownAppearance(user.userId)).frameUrl,'/media/rewards/'+replacementImage+'.webp');assert.equal((await appearance.ownAppearance(second.userId)).frameUrl,'/media/rewards/'+replacementImage+'.webp');
    const history=await api.frameDesignHistory(admin,fid);assert.equal(history.versions.length,2);assert.equal(history.versions[0].operation,'EDIT');assert.equal(history.versions[1].media_id,originalImage);
    assert.ok(!JSON.stringify(history).includes('admin_note'));
    await assert.rejects(()=>api.frameDesignHistory(user,fid),/forbidden/);
    await assert.rejects(()=>api.mutateFrame(user,{action:'edit-design',id:fid,revision:updated.revision,title:'forged',description:'',mediaId:originalImage,reason:'forged',confirmed:true}),/forbidden/);
});
test('explicit rollback restores a previous design as a new version while retaining current grants and audit',async()=>{
    const fid=versionedFrame,old=await api.adminFrameDetails(admin,fid),a=await account();await grant(fid,a.userId);
    const rights=(await q('SELECT * FROM cosmetic_frame_sources WHERE frame_id=$1 ORDER BY id',[fid])).rows;
    const restored=await api.mutateFrame(admin,{action:'rollback-design',id:fid,revision:old.revision,version:originalVersion,reason:'Явный откат внешнего вида',confirmed:true});
    assert.equal(restored.media_id,originalImage);assert.equal(restored.revision,old.revision+1);assert.equal(restored.title,'Версионная UX02');
    assert.deepEqual((await q('SELECT * FROM cosmetic_frame_sources WHERE frame_id=$1 ORDER BY id',[fid])).rows,rights);
    assert.equal(await frameSelected(),fid);assert.equal((await appearance.ownAppearance(user.userId)).frameUrl,'/media/rewards/'+originalImage+'.webp');
    const v=(await api.frameDesignHistory(admin,fid)).versions;assert.equal(v[0].operation,'ROLLBACK');assert.equal(v[0].restored_from,originalVersion);
    const {readReward}=await import('../src/modules/cosmetics/media');assert.ok(await readReward(replacementImage+'.webp',true));assert.ok(await readReward(originalImage+'.webp',true));
    await assert.rejects(()=>q('UPDATE cosmetic_frame_versions SET title=$2 WHERE frame_id=$1',[fid,'tamper']),/append-only/);
    await assert.rejects(()=>q('DELETE FROM cosmetic_frame_versions WHERE frame_id=$1',[fid]),/append-only/);
});
test('design failures are atomic: stale revision, confirmation, absent media, audit fault and concurrent archive',async()=>{
    const fid=versionedFrame;const baseline=async()=>JSON.stringify({f:(await q('SELECT * FROM cosmetic_frames WHERE id=$1',[fid])).rows,v:(await q('SELECT * FROM cosmetic_frame_versions WHERE frame_id=$1 ORDER BY revision',[fid])).rows,e:(await q('SELECT * FROM cosmetic_frame_events WHERE frame_id=$1 ORDER BY id',[fid])).rows});
    const before=await baseline(),f=await api.adminFrameDetails(admin,fid);
    for(const bad of [{revision:f.revision-1},{confirmed:false},{reason:''},{mediaId:achievementImage}]){await assert.rejects(()=>editDesign(fid,bad));assert.equal(await baseline(),before);}
    const missing=await designImage('#773355'),file=join(process.env.MEDIA_ROOT!,'rewards',missing+'.webp');renameSync(file,file+'.held');
    try{await assert.rejects(()=>editDesign(fid,{mediaId:missing}),/media_unavailable/);assert.equal(await baseline(),before);}finally{renameSync(file+'.held',file);}
    const validBytes=readFileSync(file);writeFileSync(file,Buffer.from('synthetic corrupted media'));
    try{await assert.rejects(()=>editDesign(fid,{mediaId:missing}),/media_unavailable/);assert.equal(await baseline(),before);}finally{writeFileSync(file,validBytes);}
    await q("CREATE FUNCTION cosmetic_version_audit_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.reason='Сбой аудита версии' THEN RAISE EXCEPTION 'synthetic design audit failure'; END IF; RETURN NEW; END $$");await q('CREATE TRIGGER cosmetic_version_fault BEFORE INSERT ON cosmetic_frame_events FOR EACH ROW EXECUTE FUNCTION cosmetic_version_audit_fault()');
    try{await assert.rejects(()=>editDesign(fid,{reason:'Сбой аудита версии'}),/synthetic design audit failure/);assert.equal(await baseline(),before);}finally{await q('DROP TRIGGER cosmetic_version_fault ON cosmetic_frame_events');await q('DROP FUNCTION cosmetic_version_audit_fault()');}
    const race=await Promise.allSettled([editDesign(fid,{revision:f.revision}),api.mutateFrame(admin,{action:'archive',id:fid,revision:f.revision})]);assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
});
test('archived text is editable but image changes/rollback are blocked; beta public design is protected',async()=>{
    const fid=(await draft('Архив UX02')).id;await publish(fid);const start=await api.adminFrameDetails(admin,fid);
    const archivedImage=await designImage('#516d32');const changed=await editDesign(fid,{mediaId:archivedImage});await api.mutateFrame(admin,{action:'archive',id:fid,revision:changed.revision});
    await editDesign(fid,{title:'Архив исправлен',mediaId:archivedImage});
    await assert.rejects(()=>editDesign(fid,{mediaId:originalImage}),/archived_image_protected/);
    await assert.rejects(async()=>api.mutateFrame(admin,{action:'rollback-design',id:fid,revision:(await api.adminFrameDetails(admin,fid)).revision,version:start.revision,reason:'Запрещённая замена в архиве',confirmed:true}),/archived_image_protected/);
    const archived=await api.adminFrameDetails(admin,fid);
    const textRollback=await api.mutateFrame(admin,{action:'rollback-design',id:fid,revision:archived.revision,version:changed.revision,reason:'Откат только текста архива',confirmed:true});assert.equal(textRollback.state,'ARCHIVED');assert.equal(textRollback.media_id,archivedImage);
    const betaFrame=(await q("SELECT * FROM cosmetic_frames WHERE legacy_key='beta_dragon_2026'")).rows[0],before=JSON.stringify(betaFrame),betaHash=createHash('sha256').update(readFileSync('public/avatar-frames/beta-dragon-2026.webp')).digest('hex');
    await assert.rejects(()=>editDesign(betaFrame.id,{mediaId:replacementImage}),/historical_frame_protected/);await assert.rejects(()=>api.mutateFrame(admin,{action:'rollback-design',id:betaFrame.id,revision:betaFrame.revision,version:1,reason:'Запрещённый откат beta',confirmed:true}),/historical_frame_protected/);
    assert.equal(JSON.stringify((await q('SELECT * FROM cosmetic_frames WHERE id=$1',[betaFrame.id])).rows[0]),before);assert.equal(createHash('sha256').update(readFileSync('public/avatar-frames/beta-dragon-2026.webp')).digest('hex'),betaHash);
});
test('deleting a design author redacts only the FK identity while retaining version history',async()=>{
    const writer=await account('ADMIN'),fid=(await draft('Автор версии UX02')).id;await publish(fid);
    const f=await api.adminFrameDetails(admin,fid);await api.mutateFrame(writer,{action:'edit-design',id:fid,revision:f.revision,title:'Правка автора',description:f.description,mediaId:f.media_id,reason:'История после удаления автора',confirmed:true});
    const before=(await q('SELECT revision,title,reason FROM cosmetic_frame_versions WHERE frame_id=$1 ORDER BY revision',[fid])).rows;
    await q('DELETE FROM users WHERE id=$1',[writer.userId]);assert.deepEqual((await q('SELECT revision,title,reason FROM cosmetic_frame_versions WHERE frame_id=$1 ORDER BY revision',[fid])).rows,before);assert.ok((await q('SELECT actor_user_id FROM cosmetic_frame_versions WHERE frame_id=$1',[fid])).rows.every(v=>v.actor_user_id===null));
});

let restoreProbeFrame:number,restoreProbeVersion:number;
test('prepare independently selected frame with two media versions for the restored application probe',async()=>{
    restoreProbeFrame=(await draft('Изолированное восстановление версии UX02')).id;await publish(restoreProbeFrame);restoreProbeVersion=(await api.adminFrameDetails(admin,restoreProbeFrame)).revision;
    await grant(restoreProbeFrame);await api.selectFrame(user,restoreProbeFrame,(await appearance.ownAppearance(user.userId)).revision);
    await editDesign(restoreProbeFrame,{mediaId:await designImage('#876135')});
});


test('enabled personal space keeps profile, favorites and export private without changing roles',async()=>{
    const personal=await import('../src/modules/personal/service'),a=await account(),b=await account(),marker='PRIVATE_PROFILE_'+randomUUID();
    const saved=await personal.saveReaderProfile(a,{bio:marker,genres:[],revision:0});assert.equal(saved.revision,1);
    assert.equal((await personal.ownReaderProfile(a.userId)).bio,marker);assert.equal((await personal.ownReaderProfile(b.userId)).bio,'');
    assert.ok(!JSON.stringify(await personal.exportPersonalData(b.userId)).includes(marker));
    await assert.rejects(()=>personal.saveReaderProfile(a,{bio:'stale',genres:[],revision:0}),/profile_changed/);
    const privateBook=(await q("INSERT INTO comics(slug,title,visibility,owner_user_id) VALUES($1,'Приватная тестовая история','PRIVATE',$2) RETURNING id",['personal-flags-'+randomUUID(),a.userId])).rows[0].id;
    await personal.setFavorite(a,privateBook,true);await assert.rejects(()=>personal.setFavorite(b,privateBook,true),/not_found/);
    assert.equal((await personal.favoriteBooks(a.userId)).some(x=>x.id===privateBook),true);assert.equal((await personal.favoriteBooks(b.userId)).some(x=>x.id===privateBook),false);
    assert.ok((await personal.exportPersonalData(a.userId)).favoriteRecords.some((x:{comicId:number})=>x.comicId===privateBook));
    assert.ok(!(await personal.exportPersonalData(b.userId)).favoriteRecords.some((x:{comicId:number})=>x.comicId===privateBook));
    await q('UPDATE users SET is_active=false WHERE id=$1',[a.userId]);await assert.rejects(()=>personal.saveReaderProfile(a,{bio:'forged',genres:[],revision:1}),/unauthorized/);await assert.rejects(()=>personal.setFavorite(a,privateBook,false),/unauthorized/);
    await q("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE id=$1",[b.sessionId]);await assert.rejects(()=>personal.saveReaderProfile(b,{bio:'expired',genres:[],revision:0}),/unauthorized/);
    assert.deepEqual((await q('SELECT role FROM users WHERE id=ANY($1::int[]) ORDER BY id',[[a.userId,b.userId]])).rows.map(r=>r.role),['USER','USER']);
});

test('actual pg_dump/pg_restore plus append-only MEDIA_ROOT copy restores grants, selections, audit and images', async () => {
    const backup = join(root, 'full.dump'), restored = 'cosmetic_rewards_restore_' + randomUUID().replaceAll('-', '');
    const bin = process.env.COSMETICS_PG_BIN ?? (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/18/bin/' : ''), ext = process.platform === 'win32' ? '.exe' : '';
    const container = process.env.COSMETICS_PG_CONTAINER;
    if (container)
        writeFileSync(backup, execFileSync('docker', ['exec', container, 'pg_dump', '-U', u.username, '-Fc', u.pathname.slice(1)]));
    else
        execFileSync(bin + 'pg_dump' + ext, ['-h', '127.0.0.1', '-p', u.port, '-U', u.username, '-Fc', '-f', backup, u.pathname.slice(1)]);
    await q('CREATE DATABASE "' + restored + '"');
    if (container)
        execFileSync('docker', ['exec', '-i', container, 'pg_restore', '-U', u.username, '-d', restored, '--exit-on-error'], { input: readFileSync(backup) });
    else
        execFileSync(bin + 'pg_restore' + ext, ['-h', '127.0.0.1', '-p', u.port, '-U', u.username, '-d', restored, '--exit-on-error', backup]);
    const restoreUrl = new URL(u.href);
    restoreUrl.pathname = '/' + restored;
    const r = new Pool({ connectionString: restoreUrl.href });
    try {
        const tables=['cosmetic_media','cosmetic_frames','cosmetic_frame_versions','cosmetic_frame_sources','cosmetic_frame_events','achievement_cosmetics','achievement_frame_rewards','cosmetic_progress_queue','achievement_definitions','achievement_grants','achievement_events','user_appearance','user_appearance_events'];
        for (const table of tables)
            assert.deepEqual((await r.query('SELECT * FROM ' + table + ' AS snapshot ORDER BY to_jsonb(snapshot)::text')).rows, (await q('SELECT * FROM ' + table + ' AS snapshot ORDER BY to_jsonb(snapshot)::text')).rows);
        const historical=(await r.query('SELECT DISTINCT v.media_id FROM cosmetic_frame_versions v WHERE v.media_id IS NOT NULL')).rows;
        assert.ok(historical.some(v=>v.media_id===replacementImage));
        assert.equal((await r.query('SELECT count(*)::int n FROM cosmetic_frames WHERE media_id=$1',[replacementImage])).rows[0].n,0,'restored historical-only media is not the current image of any frame');
        for (const v of historical)assert.equal((await r.query('SELECT count(*)::int n FROM cosmetic_media WHERE id=$1',[v.media_id])).rows[0].n,1);
        for (const m of (await r.query('SELECT * FROM cosmetic_media')).rows) {
            const dst = join(root, 'restored-media', 'rewards', m.filename);
            mkdirSync(join(root, 'restored-media', 'rewards'), { recursive: true });
            copyFileSync(join(process.env.MEDIA_ROOT!, 'rewards', m.filename), dst);
            assert.equal(createHash('sha256').update(readFileSync(dst)).digest('hex'), m.sha256);
            assert.ok((await sharp(readFileSync(dst)).metadata()).width);
        }
    }
    finally {
        await r.end();
    }
    const sourceDesign=(await q('SELECT media_id FROM cosmetic_frames WHERE id=$1',[restoreProbeFrame])).rows[0].media_id;
    const probe=execFileSync(process.execPath,['--conditions=react-server','--import','tsx','scripts/cosmetic-version-restore-probe.ts'],{env:{...process.env,DATABASE_URL:restoreUrl.href,MEDIA_ROOT:join(root,'restored-media'),COSMETICS_RESTORE_URL:restoreUrl.href,COSMETICS_RESTORE_FRAME:String(restoreProbeFrame),COSMETICS_RESTORE_VERSION:String(restoreProbeVersion)}}).toString();
    assert.match(probe,/RESTORED_VERSION_ROLLBACK_PASS/);
    assert.equal((await q('SELECT media_id FROM cosmetic_frames WHERE id=$1',[restoreProbeFrame])).rows[0].media_id,sourceDesign,'source database is unchanged by the isolated restore probe');
    console.log(probe.trim());
    const proof={status:'PASS',restoredApplicationRollback:'PASS',historicalOnlyMedia:replacementImage,source:u.pathname.slice(1),restoredDatabase:restored,dumpSha256:createHash('sha256').update(readFileSync(backup)).digest('hex'),media:(await q('SELECT filename,sha256,bytes,width,height FROM cosmetic_media ORDER BY id')).rows,verifiedTables:['cosmetic_media','cosmetic_frames','cosmetic_frame_versions','cosmetic_frame_sources','cosmetic_frame_events','achievement_cosmetics','achievement_frame_rewards','cosmetic_progress_queue','achievement_definitions','achievement_grants','achievement_events','user_appearance','user_appearance_events']};
    writeFileSync(join(root,'restore-proof.json'),JSON.stringify(proof,null,2));
    console.log('RESTORE_EVIDENCE: fresh isolated database and all registered reward image hashes verified');
});
