import request from 'supertest';
import app from '../src/app';
import pool from '../src/config/database';
import { claim, jobs, latestRuns, runJob } from '../src/jobs/runner';
import { useSender } from '../src/services/alerts';
import { settled } from '../src/services/background';
import { olderThan } from '../src/services/requirements';
import { hashToken } from '../src/services/sessionService';

type Person = { id: number; username: string; cookie: string };
const TOKEN = 'operator-token-for-tests-0123456789abcdef';
const api = (method: 'get' | 'post' | 'patch' | 'delete', url: string, cookie?: string, headers: Record<string, string> = {}) => {
  const r = request(app)[method](`/api${url}`).set('X-Moodie-Request', '1');
  if (cookie) r.set('Cookie', cookie);
  for (const [key, value] of Object.entries(headers)) r.set(key, value);
  return r;
};
const ops = (method: 'get' | 'post', url: string, token = TOKEN) => api(method, `/operator${url}`, undefined, { Authorization: `Bearer ${token}` });
const password = 'operations-test-password';
const register = async (username: string, extra: object = { acceptTerms: true, confirmAge: true }, headers: Record<string, string> = {}): Promise<Person> => {
  const result = await api('post', '/auth/register', undefined, headers).send({ username, email: `${username}@example.test`, password, ...extra });
  expect(result.status).toBe(201);
  return { id: Number(result.body.user.id), username, cookie: result.headers['set-cookie'][0].split(';')[0] };
};
let alerts: string[] = [];
const settings = ['OPERATOR_TOKEN', 'ALERT_WEBHOOK_URL', 'MAINTENANCE_MESSAGE', 'MINIMUM_IOS_VERSION', 'MINIMUM_AGE', 'MOODIE_LOG'];

beforeEach(async () => {
  await pool.query('TRUNCATE users, movies, auth_attempts, moderation_actions, job_runs, operator_log RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO movies(id,title,tmdb_data) VALUES(10,'First','{"id":10}')`);
  for (const name of settings) delete process.env[name];
  process.env.OPERATOR_TOKEN = TOKEN;
  process.env.ALERT_WEBHOOK_URL = 'https://hooks.example.test/moodie';
  alerts = [];
  useSender(async (_url, body) => { alerts.push(body.text); });
});
afterAll(() => { for (const name of settings) delete process.env[name]; useSender(); delete jobs.sample; });

describe('scheduled work', () => {
  const MINUTE = 60_000, at = (minutes: number) => new Date(Date.UTC(2031, 0, 1, 12, minutes));
  it('lets one runner have a job at a time, and not again until it is due', async () => {
    const first = await claim('sample', 5 * MINUTE, false, at(0));
    expect(first).toEqual(expect.any(Number));
    // Still running: nobody else may start it, even when asked by hand.
    expect(await claim('sample', 5 * MINUTE, false, at(1))).toBeNull();
    expect(await claim('sample', 5 * MINUTE, true, at(1))).toBeNull();
    await pool.query('UPDATE job_runs SET finished_at = started_at, ok = TRUE WHERE id = $1', [first]);
    // Finished, but not yet due.
    expect(await claim('sample', 5 * MINUTE, false, at(4))).toBeNull();
    expect(await claim('sample', 5 * MINUTE, true, at(4))).toEqual(expect.any(Number));
    // A run whose server died is taken over after half an hour, not before.
    expect(await claim('sample', 5 * MINUTE, false, at(20))).toBeNull();
    expect(await claim('sample', 5 * MINUTE, false, at(40))).toEqual(expect.any(Number));
    // Two servers asking at the same moment: exactly one is told yes.
    await pool.query('DELETE FROM job_runs');
    const both = await Promise.all([claim('sample', 5 * MINUTE, false, at(50)), claim('sample', 5 * MINUTE, false, at(50))]);
    expect(both.filter(id => id !== null)).toHaveLength(1);
  });

  it('records how each run ended, tells the operator about a failure, and carries on', async () => {
    let fail = false;
    jobs.sample = { every: 5 * MINUTE, run: async () => { if (fail) throw new Error('the provider said no'); return '3 things done'; } };
    expect(await runJob('sample', false, new Date(Date.now() - 20 * MINUTE))).toEqual({ ran: true, ok: true, summary: '3 things done' });
    expect(await runJob('sample')).toMatchObject({ ran: true, ok: true });
    expect(await runJob('sample')).toEqual({ ran: false });
    fail = true;
    expect(await runJob('sample', true)).toEqual({ ran: true, ok: false, error: 'the provider said no' });
    await settled();
    expect(alerts).toEqual(['Moodie: the sample job failed: the provider said no']);
    const latest = (await latestRuns()).find(run => run.job === 'sample')!;
    expect(latest).toMatchObject({ ok: false, error: 'the provider said no', late: false });
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM job_runs WHERE finished_at IS NULL')).rows[0].n).toBe(0);
    await expect(runJob('no_such_job')).rejects.toThrow('No job is called no_such_job');
    delete jobs.sample;
  });

  it('runs the real jobs against an empty database without failing', async () => {
    expect(await runJob('notifications', true)).toMatchObject({ ran: true, ok: true });
    expect(await runJob('upkeep', true)).toMatchObject({ ran: true, ok: true });
    expect((await latestRuns()).map(run => [run.job, run.ok])).toEqual([['notifications', true], ['upkeep', true]]);
  });
});

describe('a reference for every request', () => {
  it('names each request, keeps a name the caller gave, and tells the person the reference when it fails', async () => {
    const plain = await api('get', '/health');
    expect(plain.headers['x-request-id']).toMatch(/^[a-f0-9]{12}$/);
    expect((await api('get', '/health', undefined, { 'X-Request-Id': 'from-the-phone-1234' })).headers['x-request-id']).toBe('from-the-phone-1234');
    expect((await api('get', '/health', undefined, { 'X-Request-Id': 'bad id with spaces' })).headers['x-request-id']).toMatch(/^[a-f0-9]{12}$/);

    const person = await register('unlucky');
    process.env.MOODIE_LOG = 'on';
    const lines: string[] = [];
    (console.error as unknown) = (line: string) => { lines.push(String(line)); };
    const broken = jest.spyOn(pool, 'query').mockRejectedValueOnce(Object.assign(new Error('connection lost'), { code: '08006' }));
    const failed = await api('get', '/auth/me', person.cookie);
    broken.mockRestore();
    await settled();
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({ error: 'The request could not be completed. Try again.', reference: failed.headers['x-request-id'] });
    // The cause is in the log with the same reference, and was not sent to the person.
    const line = lines.find(text => text.includes('request failed'))!;
    expect(line).toContain(failed.headers['x-request-id']);
    expect(line).toContain('connection lost');
    expect(JSON.stringify(failed.body)).not.toContain('connection lost');
    expect(alerts).toEqual([`Moodie: a request failed: GET /api/auth/me (reference ${failed.headers['x-request-id']})`]);
  });
});

describe('what stands between an app and the server', () => {
  it('compares versions number by number', () => {
    expect([olderThan('1.9', '1.10'), olderThan('1.10', '1.9'), olderThan('1.2.0', '1.2'), olderThan('1.2', '1.2.1'), olderThan('2', '1.9.9'), olderThan('junk', '0.1')]).toEqual([true, false, false, true, false, true]);
  });
  it('tells an iPhone app that is too old to update, and leaves newer ones and the web alone', async () => {
    process.env.MINIMUM_IOS_VERSION = '1.2.0';
    const old = await api('get', '/auth/requirements', undefined, { 'X-Moodie-Client': 'ios/1.1.9' });
    expect(old.status).toBe(426);
    expect(old.body).toEqual({ error: 'This version of Moodie is no longer supported. Update it to keep going.', code: 'update_required', minimum: '1.2.0' });
    for (const client of ['ios/1.2.0', 'ios/1.10.0', 'ios/2.0', 'web', 'ios']) expect((await api('get', '/auth/requirements', undefined, { 'X-Moodie-Client': client })).status).toBe(200);
    expect((await api('get', '/health', undefined, { 'X-Moodie-Client': 'ios/1.0' })).body).toMatchObject({ status: 'OK', minimum_ios_version: '1.2.0', maintenance: false });
  });
  it('says the server is being worked on, in the operator’s words, while the operator can still get in', async () => {
    process.env.MAINTENANCE_MESSAGE = 'Moodie is being moved. Back within the hour.';
    const closed = await api('get', '/auth/requirements');
    expect(closed.status).toBe(503);
    expect(closed.headers['retry-after']).toBe('300');
    expect(closed.body).toEqual({ error: 'Moodie is being moved. Back within the hour.', code: 'maintenance' });
    expect((await api('get', '/health')).body.maintenance).toBe(true);
    expect((await ops('get', '/overview')).body.settings.maintenance).toBe('Moodie is being moved. Back within the hour.');
  });
});

describe('joining', () => {
  it('needs the terms accepted and the age confirmed, and keeps which terms and when, and no date of birth', async () => {
    expect((await api('get', '/auth/requirements')).body).toEqual({ minimum_age: 16, terms_version: '2026-11-30' });
    const body = { username: 'newcomer', email: 'newcomer@example.test', password };
    const noTerms = await api('post', '/auth/register').send({ ...body, confirmAge: true });
    expect([noTerms.status, noTerms.body.error]).toEqual([400, 'Accept the terms to create an account.']);
    const noAge = await api('post', '/auth/register').send({ ...body, acceptTerms: true, confirmAge: false });
    expect([noAge.status, noAge.body.error]).toEqual([400, 'Moodie is for people aged 16 and over.']);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM users')).rows[0].n).toBe(0);
    await register('newcomer');
    const kept = (await pool.query('SELECT terms_version, terms_accepted_at IS NOT NULL AS accepted, age_confirmed_at IS NOT NULL AS old_enough FROM users')).rows[0];
    expect(kept).toEqual({ terms_version: '2026-11-30', accepted: true, old_enough: true });
    const columns = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'users'")).rows.map(row => row.column_name);
    expect(columns.some(name => /birth|dob|age$/.test(name))).toBe(false);
    process.env.MINIMUM_AGE = '13';
    expect((await api('get', '/auth/requirements')).body.minimum_age).toBe(13);
    process.env.MINIMUM_AGE = '9';
    expect((await api('get', '/auth/requirements')).body.minimum_age).toBe(13);
  });
});

describe('the places an account is signed in', () => {
  it('lists them with which app, and ends another one or all the others, never this one by mistake', async () => {
    const phone = await register('roamer', undefined, { 'X-Moodie-Client': 'ios/1.2.0' });
    const signIn = async (client: string) => (await api('post', '/auth/login', undefined, { 'X-Moodie-Client': client }).send({ identifier: 'roamer', password })).headers['set-cookie'][0].split(';')[0];
    const web = await signIn('web'), tablet = await signIn('ios/1.1.0');
    const list = (await api('get', '/auth/sessions', web)).body.sessions;
    expect(list.map((s: { app: string; current: boolean }) => [s.app, s.current])).toEqual([['web', true], expect.anything(), expect.anything()]);
    expect(list.map((s: { app: string }) => s.app).sort()).toEqual(['ios/1.1.0', 'ios/1.2.0', 'web']);
    expect(JSON.stringify(list)).not.toMatch(/[a-f0-9]{64}/);
    const mine = list.find((s: { current: boolean }) => s.current), other = list.find((s: { app: string }) => s.app === 'ios/1.1.0');
    expect((await api('delete', `/auth/sessions/${mine.id}`, web)).status).toBe(404);
    expect((await api('delete', `/auth/sessions/${other.id}`, web)).body).toEqual({ ended: 1 });
    expect((await api('get', '/auth/me', tablet)).status).toBe(401);
    expect((await api('get', '/auth/me', phone.cookie)).status).toBe(200);
    // Someone else cannot end it by guessing the number.
    const stranger = await register('stranger');
    const phoneSession = (await api('get', '/auth/sessions', phone.cookie)).body.sessions.find((s: { current: boolean }) => s.current);
    expect((await api('delete', `/auth/sessions/${phoneSession.id}`, stranger.cookie)).status).toBe(404);
    expect((await api('delete', '/auth/sessions/others', web)).body).toEqual({ ended: 1 });
    expect((await api('get', '/auth/me', phone.cookie)).status).toBe(401);
    expect((await api('get', '/auth/sessions', web)).body.sessions).toHaveLength(1);
  });
});

describe('feedback', () => {
  it('reaches the operator with where it came from, tells them about a problem, and stops at ten a day', async () => {
    const person = await register('tester');
    const sent = await api('post', '/feedback', person.cookie, { 'X-Moodie-Client': 'ios/1.2.0' }).send({ kind: 'problem', message: 'The question would not save.', screen: 'daily' });
    expect(sent.status).toBe(201);
    await api('post', '/feedback', person.cookie).send({ kind: 'idea', message: 'Television, please.' });
    await settled();
    expect(alerts).toEqual(['Moodie: someone reported a problem from inside the app']);
    expect(alerts.join(' ')).not.toContain('would not save');
    const inbox = (await ops('get', '/feedback')).body.feedback;
    expect(inbox.map((f: { kind: string; username: string; context: object }) => [f.kind, f.username, f.context])).toEqual([
      ['idea', 'tester', { screen: null, platform: 'other', version: null }], ['problem', 'tester', { screen: 'daily', platform: 'ios', version: '1.2.0' }]]);
    expect((await ops('post', `/feedback/${inbox[1].id}/close`).send({ note: 'Fixed in the next build.' })).body).toEqual({ closed: true });
    expect((await ops('get', '/feedback')).body.feedback).toHaveLength(1);
    expect((await ops('get', '/feedback?status=closed')).body.feedback[0]).toMatchObject({ note: 'Fixed in the next build.' });
    expect((await api('post', '/feedback', person.cookie).send({ kind: 'problem', message: '' })).status).toBe(400);
    expect((await api('post', '/feedback', person.cookie).send({ kind: 'problem', message: 'x', screen: 'Not A Screen!' })).status).toBe(400);
    expect((await request(app).post('/api/feedback').set('X-Moodie-Request', '1').send({ kind: 'idea', message: 'x' })).status).toBe(401);
    await pool.query(`UPDATE auth_attempts SET attempts = 10 WHERE key = $1`, [hashToken(`feedback:${person.id}`)]);
    expect((await api('post', '/feedback', person.cookie).send({ kind: 'idea', message: 'One more.' })).status).toBe(429);
    // It goes when the account goes.
    await api('delete', '/auth/account', person.cookie).send({ password });
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM feedback')).rows[0].n).toBe(0);
  });
});

describe('the operator console', () => {
  it('does not exist without a long token, and counts wrong guesses', async () => {
    delete process.env.OPERATOR_TOKEN;
    expect((await ops('get', '/overview')).status).toBe(404);
    process.env.OPERATOR_TOKEN = 'too-short';
    expect((await ops('get', '/overview', 'too-short')).status).toBe(404);
    process.env.OPERATOR_TOKEN = TOKEN;
    expect((await api('get', '/operator/overview')).status).toBe(401);
    for (let i = 0; i < 9; i++) expect((await ops('get', '/overview', 'a wrong guess')).status).toBe(401);
    expect((await ops('get', '/overview', 'a wrong guess')).status).toBe(429);
    expect((await ops('get', '/overview')).status).toBe(200);
  });

  it('shows what needs the operator, lets a report be acted on while the server runs, and records what was done', async () => {
    const author = await register('author'), reader = await register('reader');
    const entry = Number((await pool.query(`INSERT INTO diary_entries(user_id,movie_id,note,visibility,happy) VALUES ($1,10,'Something unkind.','public',1) RETURNING id`, [author.id])).rows[0].id);
    expect((await ops('get', '/overview')).body.needs_you).toEqual(['the notifications job has never run', 'the upkeep job has never run']);
    await api('post', '/safety/reports', reader.cookie).send({ targetKind: 'response', targetId: entry, reason: 'Harassment', details: 'Aimed at a friend of mine.' });
    await settled();
    expect(alerts).toEqual(['Moodie: a response was reported (Harassment). See it with: ops reports']);
    expect(alerts.join(' ')).not.toMatch(/unkind|friend of mine|reader|author/);
    const overview = (await ops('get', '/overview')).body;
    expect(overview.needs_you[0]).toBe('1 open report, the oldest 0 hours old');
    expect(overview.accounts).toEqual({ total: 2, joined_today: 2, joined_this_week: 2 });
    const reports = (await ops('get', '/reports')).body.reports;
    expect(reports).toEqual([expect.objectContaining({ target_kind: 'response', target_id: entry, reason: 'Harassment', details: 'Aimed at a friend of mine.',
      reporter: 'reader', about: 'author', reported_text: 'Something unkind.', reports: 1, has_photo: false })]);
    expect((await ops('post', `/reports/${reports[0].id}/resolve`).send({ action: 'remove', reason: 'no' })).status).toBe(400);
    expect((await ops('post', `/reports/${reports[0].id}/resolve`).send({ action: 'remove', reason: 'Harassment of a named person.' })).body).toEqual({ kind: 'response', id: entry, settled: 1 });
    expect((await api('get', `/discovery/entries/${entry}`, reader.cookie)).status).toBe(404);
    // The person who reported it is told what was decided, and nothing about who or what.
    const told = (await api('get', '/notifications', reader.cookie)).body.notifications;
    expect(told).toEqual([expect.objectContaining({ kind: 'report_outcome', category: 'direct', title: 'Thank you for your report',
      body: 'It was reviewed, and what you reported has been removed.', link: { kind: 'home' }, actor: null })]);
    expect(JSON.stringify(told)).not.toMatch(/author|unkind/);
    expect((await ops('post', `/reports/${reports[0].id}/resolve`).send({ action: 'dismiss', reason: 'Already handled.' })).status).toBe(404);
    // A removal can be undone.
    expect((await ops('post', '/restore').send({ kind: 'response', id: entry, reason: 'Removed by mistake.' })).body).toEqual({ restored: true });
    expect((await api('get', `/discovery/entries/${entry}`, reader.cookie)).status).toBe(200);
    // A reported photo can be looked at, and looking is recorded.
    expect((await ops('get', `/responses/${entry}/photo`)).status).toBe(404);
    await pool.query("INSERT INTO entry_media(entry_id, kind, asset_path, alt_text) VALUES ($1, 'expression_photo', 'data:image/png;base64,iVBORw0KGgo=', 'A photo')", [entry]);
    expect((await ops('get', `/responses/${entry}/photo`)).body).toEqual({ data_url: 'data:image/png;base64,iVBORw0KGgo=', alt: 'A photo' });
    const log = (await ops('get', '/log')).body.log;
    expect(log.map((row: { action: string }) => row.action)).toEqual(['photo.view', 'restore', 'report.remove']);
    expect(log[2]).toMatchObject({ target_kind: 'response', target_id: entry, detail: { reason: 'Harassment of a named person.', settled: 1 } });
  });

  it('finds an account and helps its owner: restrict, sign out, a new recovery code, deletion on request', async () => {
    const person = await register('locked_out');
    const found = (await ops('get', '/people/LOCKED_OUT@example.test')).body;
    expect(found.person).toMatchObject({ username: 'locked_out', email: 'locked_out@example.test', terms_version: '2026-11-30' });
    expect(JSON.stringify(found)).not.toMatch(/password|recovery_hash/);
    expect(found.counts).toMatchObject({ responses: 0, sessions: 1 });
    expect((await ops('get', `/people/${person.id}`)).body.person.username).toBe('locked_out');
    expect((await ops('get', '/people/nobody')).status).toBe(404);
    // Working through a queue is not held back by the limit on changes from one address.
    await pool.query(`INSERT INTO auth_attempts(key, attempts, expires_at) VALUES ($1, 500, CURRENT_TIMESTAMP + INTERVAL '5 minutes')`, [hashToken('anonymous:::ffff:127.0.0.1')]);
    await pool.query(`INSERT INTO auth_attempts(key, attempts, expires_at) VALUES ($1, 500, CURRENT_TIMESTAMP + INTERVAL '5 minutes') ON CONFLICT DO NOTHING`, [hashToken('anonymous:127.0.0.1')]);
    expect((await ops('post', '/feedback/999/close').send({})).status).toBe(404);

    await ops('post', '/people/locked_out/restrict').send({ reason: 'Spam accounts.' });
    expect((await ops('get', '/people/locked_out')).body.restricted.reason).toBe('Spam accounts.');
    expect((await api('post', '/feedback', person.cookie).send({ kind: 'other', message: 'Why?' })).status).toBe(403);
    await ops('post', '/restore').send({ kind: 'person', id: person.id, reason: 'Checked: not spam.' });
    expect((await ops('get', '/people/locked_out')).body.restricted).toBeNull();

    expect((await ops('post', '/people/locked_out/sign-out').send({ reason: 'They lost their phone.' })).body).toEqual({ username: 'locked_out', sessions_ended: 1 });
    expect((await api('get', '/auth/me', person.cookie)).status).toBe(401);
    // Locked out with no recovery code: a new one, which works once on the recovery screen.
    const issued = (await ops('post', '/people/locked_out/recovery-code').send({ reason: 'Identity checked by video call.' })).body;
    expect(issued.recovery_code).toMatch(/^[a-f0-9]{48}$/);
    const recovered = await api('post', '/auth/recover').send({ identifier: 'locked_out', recoveryCode: issued.recovery_code, password: 'a-brand-new-password' });
    expect(recovered.status).toBe(200);
    // What was done is recorded; the code itself is not.
    const log = JSON.stringify((await ops('get', '/log')).body.log);
    expect(log).toContain('person.recovery-code');
    expect(log).toContain('Identity checked by video call.');
    expect(log).not.toContain(issued.recovery_code);

    expect((await ops('post', '/people/locked_out/delete').send({ reason: 'Asked by email.', confirm: 'wrong_name' })).status).toBe(400);
    expect((await ops('post', '/people/locked_out/delete').send({ reason: 'Asked by email.', confirm: 'locked_out' })).body).toEqual({ username: 'locked_out', deleted: true });
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM users')).rows[0].n).toBe(0);
  });

  it('tells everyone something, in their list, quietly', async () => {
    const a = await register('first_person'), b = await register('second_person'), restricted = await register('restricted_person');
    await pool.query("INSERT INTO moderation_actions(target_kind,target_id,reason) VALUES ('person',$1,'test')", [restricted.id]);
    expect((await ops('post', '/announce').send({ title: 'x', body: 'Too short a title.', reason: 'A test.' })).status).toBe(400);
    const sent = await ops('post', '/announce').send({ title: 'The terms are changing', body: 'From 1 January, replies can be shared. Read the terms in Account.', reason: 'Terms version 2027-01-01.' });
    expect(sent.body).toEqual({ people: 2 });
    for (const person of [a, b]) {
      expect((await api('get', '/notifications', person.cookie)).body.notifications).toEqual([expect.objectContaining({ kind: 'announcement', category: 'direct',
        title: 'The terms are changing', body: 'From 1 January, replies can be shared. Read the terms in Account.', link: { kind: 'home' }, actor: null, read: false })]);
    }
    const { decide } = await import('../src/notifications/policy');
    expect(decide('announcement', 'direct', { now: Date.now(), localHour: 12, quietStart: 22, quietEnd: 8, lastActive: null, off: new Set(), history: [] })).toMatchObject({ action: 'send', interruption: 'passive' });
    expect((await ops('get', '/log')).body.log[0]).toMatchObject({ action: 'announce', detail: { people: 2, reason: 'Terms version 2027-01-01.' } });
  });

  it('reads the totals and runs a job on request', async () => {
    expect((await ops('post', '/jobs/upkeep/run').send({})).body).toMatchObject({ ran: true, ok: true });
    expect((await ops('post', '/jobs/nothing/run').send({})).status).toBe(404);
    const jobsNow = (await ops('get', '/jobs')).body.jobs;
    expect(jobsNow.find((job: { job: string }) => job.job === 'upkeep')).toMatchObject({ ok: true, every_minutes: 1440 });
    const days = (await ops('get', '/metrics?days=2')).body.days;
    expect(Object.values(days as Record<string, Record<string, number>>).some(day => day['accounts.total'] === 0)).toBe(true);
    expect((await ops('get', '/overview')).body.needs_you).toEqual(['the notifications job has never run']);
  });
});
