// CI-only TLS front door for the real, immutable production standalone server.
import { createServer } from 'node:https';
import { request as upstreamRequest } from 'node:http';
import { readFileSync, lstatSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const HTTPS_ORIGIN = 'https://127.0.0.1:3102';
export function readerOrigin(env = process.env) {
  const origin = env.READER_QA_ORIGIN ?? 'http://127.0.0.1:3102';
  if (!['http://127.0.0.1:3102', HTTPS_ORIGIN].includes(origin)) {
    throw Error('Reader browser origin must be the fixed loopback fixture');
  }
  return origin;
}
export function readerTlsOptions(origin) {
  if (!['http://127.0.0.1:3102', HTTPS_ORIGIN].includes(origin)) throw Error('Invalid reader fixture origin');
  // Only these disposable loopback browser contexts trust their test certificate.
  return { ignoreHTTPSErrors: origin === HTTPS_ORIGIN };
}
export function validateFixture(env) {
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { throw Error('Disposable reader database required'); }
  if (env.CI !== 'true' || url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
      url.port !== '5432' || url.username !== 'comic_diary_ci' || url.pathname !== '/comic_diary_release' ||
      url.search || url.hash || readerOrigin(env) !== HTTPS_ORIGIN || !isAbsolute(env.RUNNER_TEMP ?? '') ||
      (env.COMIC_DIARY_PUBLIC_ORIGIN && env.COMIC_DIARY_PUBLIC_ORIGIN !== HTTPS_ORIGIN)) {
    throw Error('Disposable loopback HTTPS reader fixture required');
  }
  if (env.RESEND_API_KEY || Object.entries(env).some(([key, value]) =>
    /^(AUTH_.*ENABLED|PASSWORD_RESET_.*ENABLED|REGISTRATION_ACTIVATION_.*ENABLED)$/.test(key) && value === 'true')) {
    throw Error('Reader fixture cannot enable mail or accept provider credentials');
  }
  return { origin: HTTPS_ORIGIN, tls: join(env.RUNNER_TEMP, 'reader-tls') };
}

export function tlsFront(credentials, upstreamPort = 3112) {
  return createServer(credentials, (request, response) => {
    // Never repair a hostile Host/Origin to make production CSRF checks pass.
    if (request.headers.host !== '127.0.0.1:3102') {
      response.writeHead(400); response.end('Invalid fixture host'); return;
    }
    const headers = { ...request.headers };
    for (const name of Object.keys(headers)) {
      if (name.startsWith('x-forwarded-') || ['forwarded', 'connection', 'upgrade'].includes(name)) delete headers[name];
    }
    headers['x-forwarded-proto'] = 'https';
    headers['x-forwarded-host'] = '127.0.0.1:3102';
    headers['x-forwarded-port'] = '3102';
    const upstream = upstreamRequest({ hostname: '127.0.0.1', port: upstreamPort,
      path: request.url, method: request.method, headers }, result => {
      response.writeHead(result.statusCode, result.headers); result.pipe(response);
    });
    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502);
      response.end('Fixture upstream unavailable');
    });
    request.on('error', () => upstream.destroy());
    request.pipe(upstream);
  });
}

async function main() {
  const config = validateFixture(process.env);
  const keyPath = join(config.tls, 'key.pem'), certPath = join(config.tls, 'cert.pem');
  if (lstatSync(config.tls).isSymbolicLink() ||
      ![keyPath, certPath].every(path => lstatSync(path).isFile() && !lstatSync(path).isSymbolicLink()) ||
      (lstatSync(keyPath).mode & 0o077) !== 0) throw Error('Unsafe disposable TLS files');
  const server = tlsFront({ key: readFileSync(keyPath), cert: readFileSync(certPath) });
  const child = spawn(process.execPath, ['.next/standalone/server.js'], {
    env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: '3112', NODE_ENV: 'production',
      COMIC_DIARY_PUBLIC_ORIGIN: config.origin }, stdio: 'inherit',
  });
  let closing = false;
  const stop = code => {
    if (closing) return;
    closing = true;
    process.exitCode = code;
    server.closeAllConnections(); server.close();
    if (child.exitCode !== null || child.signalCode !== null) { process.exit(code); return; }
    child.once('exit', () => process.exit(code));
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 5000).unref();
  };
  child.on('error', () => stop(1));
  child.on('exit', code => { if (!closing) stop(code || 1); });
  server.on('error', () => stop(1));
  process.on('SIGTERM', () => stop(0));
  process.on('SIGINT', () => stop(1));
  server.listen(3102, '127.0.0.1', () => console.log('READER_FIXTURE=PRODUCTION_HTTPS_STANDALONE; NO_DEV_COMPILER'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('READER_FIXTURE=REFUSED; DETAILS_SUPPRESSED'); process.exitCode = 1; });
}
