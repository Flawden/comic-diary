import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { checkServerIdentity } from 'node:tls';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { HTTPS_ORIGIN, readerOrigin, readerTlsOptions, validateFixture, tlsFront } from './reader-browser-fixture.mjs';

const valid = () => ({ CI: 'true', RUNNER_TEMP: resolve(tmpdir()), READER_QA_ORIGIN: HTTPS_ORIGIN,
  DATABASE_URL: 'postgresql://comic_diary_ci:synthetic@127.0.0.1:5432/comic_diary_release' });

test('fixture requires disposable local PostgreSQL, HTTPS, no mail credentials', () => {
  assert.equal(validateFixture(valid()).origin, HTTPS_ORIGIN);
  for (const change of [
    { CI: 'false' }, { DATABASE_URL: 'postgresql://comic_diary_ci:x@remote.invalid:5432/comic_diary_release' },
    { DATABASE_URL: 'postgresql://comic_diary_ci:x@127.0.0.1:5432/real_database' },
    { DATABASE_URL: 'postgresql://comic_diary_ci:x@127.0.0.1:5433/comic_diary_release' },
    { READER_QA_ORIGIN: 'http://127.0.0.1:3102' }, { COMIC_DIARY_PUBLIC_ORIGIN: 'https://dracoteka.com' },
    { RESEND_API_KEY: 'SECRET_SENTINEL' }, { AUTH_ACTIVATION_WORKER_ENABLED: 'true' },
  ]) {
    assert.throws(() => validateFixture({ ...valid(), ...change }), error => !error.message.includes('SECRET_SENTINEL'));
  }
});

test('browser certificate exception is limited to the exact loopback HTTPS fixture', () => {
  assert.equal(readerOrigin({}), 'http://127.0.0.1:3102');
  assert.deepEqual(readerTlsOptions(HTTPS_ORIGIN), { ignoreHTTPSErrors: true });
  assert.deepEqual(readerTlsOptions(readerOrigin({})), { ignoreHTTPSErrors: false });
  for (const value of ['https://dracoteka.com', 'https://127.0.0.1:3102@remote.invalid', 'http://localhost:3102']) {
    assert.throws(() => readerOrigin({ READER_QA_ORIGIN: value }));
    assert.throws(() => readerTlsOptions(value));
  }
});

test('real TLS front preserves Origin, rejects hostile Host and sanitizes forwarded headers', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'comic-reader-tls-'));
  t.after(() => {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep + 'comic-reader-tls-'));
    assert.ok(lstatSync(directory).isDirectory() && !lstatSync(directory).isSymbolicLink());
    rmSync(directory, { recursive: true });
  });
  execFileSync(process.env.READER_FIXTURE_OPENSSL ?? 'openssl', ['req', '-x509', '-newkey', 'rsa:2048',
    '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
    '-keyout', join(directory, 'key.pem'), '-out', join(directory, 'cert.pem')], { stdio: 'pipe' });
  let upstreamCalls = 0;
  const upstream = createServer((req, res) => {
    upstreamCalls++;
    res.writeHead(req.headers.origin === HTTPS_ORIGIN ? 200 : 403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ origin: req.headers.origin, host: req.headers.host,
      proto: req.headers['x-forwarded-proto'], forwardedHost: req.headers['x-forwarded-host'],
      forwardedPort: req.headers['x-forwarded-port'], forwarded: req.headers.forwarded ?? null }));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const front = tlsFront({ key: readFileSync(join(directory, 'key.pem')), cert: readFileSync(join(directory, 'cert.pem')) }, upstream.address().port);
  await new Promise(resolve => front.listen(0, '127.0.0.1', resolve));
  t.after(() => { front.closeAllConnections(); front.close(); });
  const send = headers => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: front.address().port, path: '/probe',
      ca: readFileSync(join(directory, 'cert.pem')),
      // Check the fixed TLS transport identity even when deliberately forging
      // the independent HTTP Host field below. Certificate checks stay enabled.
      checkServerIdentity: (_name, certificate) => checkServerIdentity('127.0.0.1', certificate),
      headers: { Host: '127.0.0.1:3102', Origin: HTTPS_ORIGIN, ...headers } }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject); req.end();
  });
  const result = await send({ 'x-forwarded-proto': 'http', 'x-forwarded-host': 'hostile.invalid',
    'x-forwarded-port': '80', forwarded: 'host=hostile.invalid' });
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body), { origin: HTTPS_ORIGIN, host: '127.0.0.1:3102',
    proto: 'https', forwardedHost: '127.0.0.1:3102', forwardedPort: '3102', forwarded: null });
  assert.equal((await send({ Origin: 'https://hostile.invalid' })).status, 403);
  const before = upstreamCalls;
  assert.equal((await send({ Host: 'hostile.invalid' })).status, 400);
  assert.equal(upstreamCalls, before);
});
