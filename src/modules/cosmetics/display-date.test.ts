import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {rewardDate, rewardDateTime} from './display-date';

test('reward dates preserve the UTC calendar day and explicitly label event time', () => {
    assert.equal(rewardDate('2026-01-01T00:30:00Z'), '01.01.2026');
    assert.equal(rewardDateTime('2026-01-01T00:30:00Z'), '01.01.2026, 00:30:00 UTC');
    assert.equal(rewardDate('2025-12-31T23:30:00-03:00'), '01.01.2026');
    assert.equal(rewardDateTime('2026-01-01T03:30:00+03:00'), '01.01.2026, 00:30:00 UTC');
});

test('server and client formatting agrees across host timezone and locale, including midnight and DST', () => {
    const script = `const {rewardDate,rewardDateTime}=require('./src/modules/cosmetics/display-date.ts');
      const values=['2026-01-01T00:30:00Z','2026-07-01T23:30:00Z','2026-11-01T08:30:00Z'];
      console.log(JSON.stringify({offset:new Date(values[0]).getTimezoneOffset(),
        rows:values.map(v=>[rewardDate(v),rewardDateTime(v)])}));`;
    const results = [];
    for (const [TZ, LANG] of [['UTC','ru_RU.UTF-8'], ['Europe/Moscow','en_US.UTF-8'],
        ['America/Los_Angeles','en_US.UTF-8'], ['Pacific/Kiritimati','ja_JP.UTF-8']]) {
        const p = spawnSync(process.execPath, ['--import','tsx','-e',script], {
            encoding:'utf8', env:{...process.env, TZ, LANG},
        });
        assert.equal(p.status, 0, p.stderr);
        results.push(JSON.parse(p.stdout));
    }
    assert.equal(new Set(results.map(r => r.offset)).size, 4, 'Test must actually change host timezone');
    for (const r of results) assert.deepEqual(r.rows, results[0].rows);
});
