import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

// Run after npm run build. Every write stays in this disposable directory.
const directory = await mkdtemp(path.join(tmpdir(), 'moodie-persistence-'));
const databasePath = path.join(directory, 'database');
let child;
let base;
async function stop() {
  if (!child || child.exitCode !== null) return;
  const current = child;
  const exited = once(current, 'exit');
  current.kill('SIGTERM');
  await exited;
  child = undefined;
}
const operatorToken = 'smoke-test-operator-token-0123456789abcdef';
async function start(dataPath = databasePath) {
  child = spawn(process.execPath, ['server/dist/index.js'], {
    cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'production', DATABASE_DRIVER: 'embedded', COOKIE_SECURE: 'false', DATABASE_PATH: dataPath, DATABASE_SNAPSHOT_PATH: '', TMDB_API_KEY: '', PORT: '0', VERCEL: '', OPERATOR_TOKEN: operatorToken },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  base = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${output}`)), 20000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); if (!output.includes('is ready')) reject(new Error(`Server exited ${code}: ${output}`)); });
    child.stderr.on('data', chunk => { output += chunk; });
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/ready at (http:\/\/localhost:\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
}
async function api(route, { method = 'GET', body, cookie } = {}) {
  const response = await fetch(`${base}/api${route}`, { method, headers: { 'Content-Type': 'application/json', 'X-Moodie-Request': '1', ...(cookie ? { Cookie: cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0], data: response.status === 204 ? null : await response.json() };
}
try {
  await start();
  const page = await fetch(`${base}/signup`);
  assert.equal(page.status, 200);
  // A page of the app says what it may load, asks for no device powers, and is always asked for again; its built files may be kept.
  assert.match(page.headers.get('content-security-policy') ?? '', /^default-src 'self'; script-src 'self';/);
  assert.match(page.headers.get('permissions-policy') ?? '', /camera=\(\)/);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  const built = (await page.text()).match(/\/assets\/[^"]+\.js/)?.[0];
  assert.ok(built, 'the page names its built script');
  assert.equal((await fetch(`${base}${built}`)).headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const account = await api('/auth/register', { method: 'POST', body: { email: 'restart@example.test', username: 'restart_test', password: 'disposable-test-password', acceptTerms: true, confirmAge: true } });
  assert.equal(account.status, 201);
  const cookie = account.cookie;
  await stop();
  const db = await PGlite.create(databasePath);
  await db.query("INSERT INTO movies (id, title, overview, release_date) VALUES (501,'Persistence Film','A test film','2020-01-01')");
  await db.close();
  await start();
  assert.equal((await api('/auth/me', { cookie })).data.user.username, 'restart_test');
  const entry = await api('/diary', { method: 'POST', cookie, body: { movieId: 501, watchedOn: '2026-07-01', note: 'Kept after restart', visibility: 'private', emotions: { neutral: 0, happy: 1, sad: 0, angry: 0, fearful: 0, disgusted: 0, surprised: 0 } } });
  assert.equal(entry.status, 201);
  assert.equal((await api('/library/saved', { method: 'POST', cookie, body: { movieId: 501 } })).status, 201);
  // A second server must fail instead of corrupting an already open database.
  const contender = spawn(process.execPath, ['server/dist/index.js'], { env: { ...process.env, NODE_ENV: 'production', DATABASE_DRIVER: 'embedded', DATABASE_PATH: databasePath, PORT: '0', VERCEL: '' }, stdio: 'pipe' });
  let contention = '';
  contender.stderr.on('data', chunk => { contention += chunk; });
  const [code] = await once(contender, 'exit');
  assert.equal(code, 1); assert.match(contention, /already in use/);
  await stop();
  await start();
  assert.equal((await api('/diary', { cookie })).data.entries[0].note, 'Kept after restart');
  // What a phone reads on opening: the day's question (kept in source, so the built server carries it),
  // an answer that survives, discovery, and a device that can be registered and forgotten.
  // Running it alone: the operator console and the scheduled work exist in the built server, behind the token.
  const operator = async (route, body) => {
    const response = await fetch(`${base}/api/operator${route}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${operatorToken}`, 'X-Moodie-Request': '1', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await fetch(`${base}/api/operator/overview`)).status, 401);
  assert.equal((await api('/feedback', { method: 'POST', cookie, body: { kind: 'idea', message: 'Sent by the production smoke test.' } })).status, 201);
  const overview = await operator('/overview');
  assert.equal(overview.status, 200); assert.equal(overview.data.accounts.total, 1); assert.equal(overview.data.feedback.open, 1);
  const ran = await operator('/jobs/upkeep/run', {});
  assert.equal(ran.data.ok, true, ran.data.error);
  const delivered = await operator('/jobs/notifications/run', {});
  assert.equal(delivered.data.ok, true, delivered.data.error);
  // The terminal client is part of the build too, and works against the running server.
  const console_ = spawn(process.execPath, ['server/dist/scripts/ops.js', 'overview'], { env: { ...process.env, OPERATOR_TOKEN: operatorToken, MOODIE_API: `${base}/api` }, stdio: 'pipe' });
  let printed = ''; console_.stdout.on('data', chunk => { printed += chunk; });
  const [consoleCode] = await once(console_, 'exit');
  assert.equal(consoleCode, 0); assert.match(printed, /Accounts 1 /); assert.match(printed, /1 piece of feedback unread/);
  // Nothing anyone wrote is readable without signing in, and every answer carries a reference.
  const outside = await fetch(`${base}/api/discovery/feed`);
  assert.equal(outside.status, 401); assert.match(outside.headers.get('x-request-id') ?? '', /^[a-f0-9]{12}$/);
  const day = new Date().toISOString().slice(0, 10);
  const today = await api(`/today?day=${day}`, { cookie });
  assert.equal(today.status, 200); assert.ok(today.data.question.prompt.length > 5);
  // A recommendation as a link: read with no account, and the page a messaging app is handed carries the film in its head.
  const made = await api('/links', { method: 'POST', cookie, body: { movieId: 501, reason: 'Kept after restart, and worth it.' } });
  assert.equal(made.status, 201);
  const read = await fetch(`${base}/api/links/open/${made.data.link.token}`);
  assert.equal(read.status, 200); assert.equal((await read.json()).sender.username, 'restart_test');
  const shared = await fetch(`${base}${made.data.link.path}`);
  assert.equal(shared.status, 200); assert.equal(shared.headers.get('x-robots-tag'), 'noindex, nofollow');
  const sharedPage = await shared.text();
  assert.match(sharedPage, /<meta property="og:title" content="restart_test recommends Persistence Film" \/>/); assert.match(sharedPage, /<div id="root"><\/div>/);
  assert.doesNotMatch(await (await fetch(`${base}/r/no-such-link-at-all-000000`)).text(), /og:title/);
  const hand = await api(`/tonight?day=${day}`, { cookie });
  // The one saved film is already in the diary, so it is not dealt; it can still be chosen by name.
  assert.equal(hand.status, 200); assert.deepEqual(hand.data.films, []);
  const chosen = await api('/tonight/pick', { method: 'PUT', cookie, body: { day, movieId: 501 } });
  assert.equal(chosen.data.pick.film.id, 501); assert.equal(chosen.data.films.length, 0);
  assert.equal((await api(`/tonight/pick?day=${day}`, { method: 'DELETE', cookie })).data.pick, null);
  const answered = await api('/daily/answer', { method: 'PUT', cookie, body: { day, movieId: 501 } });
  assert.equal(answered.status, 200); assert.equal(answered.data.mine.film.id, 501);
  assert.equal((await api(`/today?day=${day}`, { cookie })).data.question.answered, true);
  assert.equal((await api('/discovery/for-you', { cookie })).data.connected, false);
  const device = 'ab'.repeat(32);
  assert.equal((await api('/devices', { method: 'PUT', cookie, body: { token: device, environment: 'production' } })).status, 204);
  assert.equal((await api(`/devices/${device}`, { method: 'DELETE', cookie })).status, 204);
  assert.equal((await api('/library/saved', { cookie })).data.films[0].movie_id, 501);
  const removed = await api(`/diary/${entry.data.entry.id}`, { method: 'DELETE', cookie });
  assert.equal(removed.status, 204);
  await api('/library/saved/501', { method: 'DELETE', cookie });
  await stop();
  // Verify a consistent backup can restore the account and deletion state.
  const source = await PGlite.create(databasePath);
  const snapshot = await source.dumpDataDir('gzip');
  await source.close();
  const restoredPath = path.join(directory, 'restored');
  const restored = await PGlite.create({ dataDir: restoredPath, loadDataDir: snapshot });
  await restored.close();
  await start(restoredPath);
  assert.equal((await api('/auth/me', { cookie })).data.user.username, 'restart_test');
  assert.deepEqual((await api('/diary', { cookie })).data.entries, []);
  assert.deepEqual((await api('/library/saved', { cookie })).data.films, []);
  await api('/auth/logout', { method: 'POST', cookie });
  await stop(); await start(restoredPath);
  assert.equal((await api('/auth/me', { cookie })).status, 401);
  console.log('PASS: production routes, account/session persistence, diary/saved persistence, today and the daily question, discovery, devices, the operator console and scheduled jobs, exclusive database access, backup restore, durable deletion, and logout revocation.');
} finally {
  await stop();
  await rm(directory, { recursive: true, force: true });
}
