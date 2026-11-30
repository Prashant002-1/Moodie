import { createPublicKey, generateKeyPairSync, verify } from 'crypto';
import http2 from 'http2';
import { AddressInfo } from 'net';
import request from 'supertest';
import app from '../src/app';
import pool from '../src/config/database';
import { apnsPusher } from '../src/notifications/push';
import { questionFor } from '../src/services/daily';

type Person = { id: number; username: string; cookie: string };
const get = (url: string, p: Person) => request(app).get(`/api${url}`).set('Cookie', p.cookie);
const send = (url: string, p: Person, body: object = {}, method: 'post' | 'patch' | 'put' | 'delete' = 'post') => request(app)[method](`/api${url}`).set('Cookie', p.cookie).set('X-Moodie-Request', '1').send(body);
const register = async (username: string): Promise<Person> => {
  const result = await request(app).post('/api/auth/register').set('X-Moodie-Request', '1').send({ username, email: `${username}@example.test`, password: 'daily-test-password', acceptTerms: true, confirmAge: true });
  expect(result.status).toBe(201);
  return { id: Number(result.body.user.id), username, cookie: result.headers['set-cookie'][0].split(';')[0] };
};
const follow = (a: Person, b: Person) => pool.query('INSERT INTO follows(follower_id,followed_id) VALUES($1,$2)', [a.id, b.id]);
const today = new Date().toISOString().slice(0, 10);
const shift = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const token = (seed: string) => seed.repeat(64).slice(0, 64);

beforeEach(async () => {
  await pool.query('TRUNCATE users, movies, auth_attempts, moderation_actions RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO movies(id,title,poster_path,tmdb_data) VALUES(10,'First','/a.jpg','{"id":10}'),(11,'Second','/b.jpg','{"id":11}'),(12,'Third','/c.jpg','{"id":12}')`);
});

describe('the daily question', () => {
  it('is the same question for everyone on a day, changes the next day, and comes round again', () => {
    expect(questionFor('2026-01-01')).toEqual(questionFor('2026-01-01'));
    expect(questionFor('2026-01-02').id).not.toBe(questionFor('2026-01-01').id);
    expect(questionFor('2026-03-02').id).toBe(questionFor('2026-01-01').id);
    expect(questionFor('2025-12-31').prompt).toBeTruthy();
  });

  it('shows who has answered but not what, until you answer; then groups people by the film they chose', async () => {
    const viewer = await register('asker'), friend = await register('friend'), other = await register('other');
    await follow(viewer, friend);
    await send('/daily/answer', friend, { day: today, movieId: 10 }, 'put');
    await send('/daily/answer', other, { day: today, movieId: 10 }, 'put');
    const before = await get(`/daily?day=${today}`, viewer);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ day: today, open: true, revealed: false, mine: null, answers: [], answered: { total: 2, following: [{ id: friend.id, username: 'friend' }] } });
    expect(before.body.question.prompt).toBe(questionFor(today).prompt);
    const after = await send('/daily/answer', viewer, { day: today, movieId: 11 }, 'put');
    expect(after.body.revealed).toBe(true);
    expect(after.body.mine.film).toMatchObject({ id: 11, title: 'Second' });
    expect(after.body.answers.map((group: { film: { title: string }; you: boolean; people: { username: string }[] }) => [group.film.title, group.you, group.people.map(p => p.username)]))
      .toEqual([['Second', true, []], ['First', false, ['friend', 'other']]]);
    // Changing your mind replaces the answer; there is one a day.
    const changed = await send('/daily/answer', viewer, { day: today, movieId: 10 }, 'put');
    expect(changed.body.answers).toHaveLength(1);
    expect(changed.body.answers[0]).toMatchObject({ you: true, people: [{ username: 'friend', following: true }, { username: 'other', following: false }] });
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM daily_answers WHERE user_id = $1', [viewer.id])).rows[0].n).toBe(1);
    const cleared = await request(app).delete(`/api/daily/answer?day=${today}`).set('Cookie', viewer.cookie).set('X-Moodie-Request', '1');
    expect(cleared.body).toMatchObject({ mine: null, revealed: false, answers: [] });
  });

  it('opens yesterday to read, and does not take an answer for a day that is over or has not come', async () => {
    const viewer = await register('late'), friend = await register('early');
    await pool.query("INSERT INTO daily_answers(user_id, day, question_id, movie_id) VALUES($1, $2::date, 'x', 12)", [friend.id, shift(-1)]);
    const result = await get(`/daily?day=${today}`, viewer);
    expect(result.body.previous).toMatchObject({ day: shift(-1), open: true });
    const old = await get(`/daily?day=${shift(-3)}`, viewer);
    expect(old.body).toMatchObject({ open: false, revealed: true });
    expect((await send('/daily/answer', viewer, { day: shift(-3), movieId: 10 }, 'put')).status).toBe(409);
    expect((await get(`/daily?day=${shift(5)}`, viewer)).status).toBe(400);
    expect((await get('/daily?day=tomorrow', viewer)).status).toBe(400);
    expect((await request(app).get('/api/daily')).status).toBe(401);
  });

  it('never shows the answer of someone who blocked you, and puts a film in your diary only when you ask and it is not there', async () => {
    const viewer = await register('careful'), blocked = await register('blocked');
    await send('/daily/answer', blocked, { day: today, movieId: 10 }, 'put');
    await pool.query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES($1,$2)', [blocked.id, viewer.id]);
    const answered = await send('/daily/answer', viewer, { day: today, movieId: 11, enjoyment: 'loved' }, 'put');
    expect(answered.body.answers).toHaveLength(1);
    expect(answered.body.answered.total).toBe(0);
    const diary = await pool.query('SELECT movie_id, enjoyment, visibility, note FROM diary_entries WHERE user_id = $1', [viewer.id]);
    expect(diary.rows).toEqual([{ movie_id: 11, enjoyment: 'loved', visibility: 'public', note: '' }]);
    await send('/daily/answer', viewer, { day: today, movieId: 11, enjoyment: 'liked' }, 'put');
    await send('/daily/answer', viewer, { day: today, movieId: 12 }, 'put');
    expect((await pool.query('SELECT movie_id, enjoyment FROM diary_entries WHERE user_id = $1', [viewer.id])).rows).toEqual([{ movie_id: 11, enjoyment: 'loved' }]);
    expect((await send('/daily/answer', viewer, { day: today, movieId: 999999 }, 'put')).status).toBe(404);
  });
});

describe('today', () => {
  it('gathers the question, what is waiting, what is new, a memory and one film in a single read', async () => {
    const viewer = await register('opener'), friend = await register('sender');
    await follow(viewer, friend); await follow(friend, viewer);
    await pool.query("INSERT INTO film_suggestions(sender_id,recipient_id,movie_id,origin,reason) VALUES($1,$2,10,'sent','For you.')", [friend.id, viewer.id]);
    await pool.query("INSERT INTO diary_entries(user_id,movie_id,note,visibility,enjoyment) VALUES($1,11,'Words.','public','loved')", [friend.id]);
    await pool.query("INSERT INTO diary_entries(user_id,movie_id,note,visibility,enjoyment,watched_on) VALUES($1,12,'A year on.','private','liked',($2::date - INTERVAL '1 year')::date)", [viewer.id, today]);
    await send('/daily/answer', friend, { day: today, movieId: 12 }, 'put');
    const result = await get(`/today?day=${today}`, viewer);
    expect(result.status).toBe(200);
    expect(result.body.question).toMatchObject({ prompt: questionFor(today).prompt, answered: false, mine: null, friends: [{ username: 'sender' }], total: 1 });
    expect(result.body.waiting).toEqual({ to_watch: 1, reminders_due: 0, to_reply: 0 });
    // A follow and a recommendation are addressed to the viewer; the friend's response is counted apart.
    expect(result.body.activity).toMatchObject({ unseen: 2, new_responses: 1, seen_at: null });
    expect(result.body.memory).toMatchObject({ years: 1, months: 0, entry: { title: 'Third', enjoyment: 'liked' } });
    expect(result.body.film.film.title).toBe('Second');
    expect(result.body).toMatchObject({ diary: 1, connected: true });
    const seen = await send('/discovery/activity/seen', viewer);
    expect(seen.body).toMatchObject({ unseen: 0, unseenResponses: 0 });
    expect(seen.body.seenAt).toBeTruthy();
    expect((await get(`/today?day=${today}`, viewer)).body.activity).toMatchObject({ unseen: 0, new_responses: 0 });
    const list = await get('/discovery/activity?includeSuggestions=true', viewer);
    expect(list.body).toMatchObject({ unseen: 0 });
    expect(list.body.activity.length).toBe(2);
  });

  it('has no memory to offer when nothing was watched on this day, and no film for someone unconnected', async () => {
    const viewer = await register('fresh');
    const result = await get('/today', viewer);
    expect(result.body).toMatchObject({ memory: null, film: null, connected: false, diary: 0, activity: { unseen: 0 } });
  });
});

describe('phones', () => {
  it('remembers a device, moves it to whoever signed in on it last, and forgets it when asked', async () => {
    const a = await register('owner'), b = await register('next_owner');
    expect((await send('/devices', a, { token: token('a1'), environment: 'sandbox' }, 'put')).status).toBe(204);
    expect((await send('/devices', b, { token: token('a1'), environment: 'production' }, 'put')).status).toBe(204);
    expect((await pool.query('SELECT user_id, environment FROM push_devices')).rows).toEqual([{ user_id: b.id, environment: 'production' }]);
    // Someone else cannot remove a device that is not theirs.
    await send(`/devices/${token('a1')}`, a, {}, 'delete');
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM push_devices')).rows[0].n).toBe(1);
    expect((await send(`/devices/${token('a1')}`, b, {}, 'delete')).status).toBe(204);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM push_devices')).rows[0].n).toBe(0);
    expect((await send('/devices', a, { token: 'not-a-token', environment: 'sandbox' }, 'put')).status).toBe(400);
  });

  it('takes a person’s answers, devices and set-aside films with them when they delete their account', async () => {
    const leaving = await register('leaving'), staying = await register('staying');
    await send('/daily/answer', leaving, { day: today, movieId: 10 }, 'put');
    await send('/daily/answer', staying, { day: today, movieId: 10 }, 'put');
    await send('/devices', leaving, { token: token('e5'), environment: 'production' }, 'put');
    await send('/discovery/for-you/11/hidden', leaving, {}, 'put');
    expect((await send('/auth/account', leaving, { password: 'daily-test-password' }, 'delete')).status).toBe(204);
    await send('/discovery/people/' + staying.id + '/follow', leaving);
    for (const table of ['daily_answers', 'push_devices', 'discovery_hidden', 'notifications', 'notification_preferences']) {
      expect((await pool.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE user_id = $1`, [leaving.id])).rows[0].n).toBe(0);
    }
    // The follow they made, and the notification it raised for someone else, go with them.
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM notifications')).rows[0].n).toBe(0);
    const remaining = await get(`/daily?day=${today}`, staying);
    expect(remaining.body.answers).toEqual([expect.objectContaining({ you: true, people: [] })]);
  });

  it('speaks Apple’s protocol: a signed provider token, the app as topic, the device in the path, and gone for a dead token', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const received: { headers: http2.IncomingHttpHeaders; body: string }[] = [];
    const server = http2.createServer();
    server.on('stream', (stream, headers) => {
      let body = '';
      stream.on('data', chunk => { body += chunk; });
      stream.on('end', () => {
        received.push({ headers, body });
        const dead = String(headers[':path']).endsWith('dead');
        stream.respond({ ':status': dead ? 410 : 200, 'content-type': 'application/json' });
        stream.end(dead ? JSON.stringify({ reason: 'Unregistered' }) : '');
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const pusher = apnsPusher({ key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), keyId: 'KEY123', teamId: 'TEAM456', bundleId: 'app.moodie.test', origins: { sandbox: origin, production: origin } });
    try {
      const message = { token: 'abc123', environment: 'sandbox' as const, title: 'ananya thought of you', body: 'Scream', thread: 'moodie-7', badge: 2, relevance: 1,
        data: { id: 7, kind: 'recommendation', link: { kind: 'suggestion', id: 3 } } };
      expect(await pusher.send(message)).toEqual({ status: 'sent' });
      expect(await pusher.send({ ...message, token: 'dead' })).toEqual({ status: 'gone' });
      // Something Moodie planned on its own goes quietly: no sound, the lower priority.
      expect(await pusher.send({ ...message, token: 'quiet1', interruption: 'passive', relevance: 0.3 })).toEqual({ status: 'sent' });
      const [first, , quiet] = received;
      expect(first.headers).toMatchObject({ ':method': 'POST', ':path': '/3/device/abc123', 'apns-topic': 'app.moodie.test', 'apns-push-type': 'alert', 'apns-collapse-id': 'moodie-7', 'apns-priority': '10' });
      expect(Number(first.headers['apns-expiration'])).toBeGreaterThan(Date.now() / 1000);
      expect(JSON.parse(first.body)).toEqual({ aps: { alert: { title: 'ananya thought of you', body: 'Scream' }, sound: 'default', 'thread-id': 'moodie-7', badge: 2, 'interruption-level': 'active', 'relevance-score': 1 },
        moodie: { id: 7, kind: 'recommendation', link: { kind: 'suggestion', id: 3 } } });
      expect(quiet.headers['apns-priority']).toBe('5');
      expect(JSON.parse(quiet.body).aps).toMatchObject({ 'interruption-level': 'passive', 'relevance-score': 0.3 });
      expect(JSON.parse(quiet.body).aps.sound).toBeUndefined();
      const [head, claims, signature] = String(first.headers.authorization).replace('bearer ', '').split('.');
      expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'KEY123' });
      expect(JSON.parse(Buffer.from(claims, 'base64url').toString()).iss).toBe('TEAM456');
      expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true);
      // The provider token is reused, not minted for every notification.
      expect(received[1].headers.authorization).toBe(first.headers.authorization);
    } finally { pusher.close?.(); await new Promise(resolve => server.close(resolve)); }
  });
});
