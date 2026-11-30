import request from 'supertest';
import app from '../src/app';
import pool from '../src/config/database';
import { NO_LONGER_APPLIES } from '../src/notifications/mailer';
import { planAll } from '../src/notifications/planner';
import { Category, Sent, Situation, decide, fatiguePause, inQuietHours, returnDue, noteHour, stageOf, targetHour, usualHour } from '../src/notifications/policy';
import { NO_DEVICE, PushMessage, Pusher, deliverNotifications } from '../src/notifications/push';

type Person = { id: number; username: string; cookie: string };
const get = (url: string, p: Person) => request(app).get(`/api${url}`).set('Cookie', p.cookie);
const send = (url: string, p: Person, body: object = {}, method: 'post' | 'patch' | 'put' | 'delete' = 'post') => request(app)[method](`/api${url}`).set('Cookie', p.cookie).set('X-Moodie-Request', '1').send(body);
const register = async (username: string): Promise<Person> => {
  const result = await request(app).post('/api/auth/register').set('X-Moodie-Request', '1').send({ username, email: `${username}@example.test`, password: 'notify-test-password', acceptTerms: true, confirmAge: true });
  expect(result.status).toBe(201);
  return { id: Number(result.body.user.id), username, cookie: result.headers['set-cookie'][0].split(';')[0] };
};
const follow = (a: Person, b: Person) => pool.query('INSERT INTO follows(follower_id,followed_id) VALUES($1,$2)', [a.id, b.id]);
const respond = async (person: Person, movieId: number, note = 'A few words.', visibility = 'public', enjoyment: string | null = 'loved') =>
  Number((await pool.query(`INSERT INTO diary_entries(user_id,movie_id,note,visibility,enjoyment,happy) VALUES($1,$2,$3,$4,$5,1) RETURNING id`, [person.id, movieId, note, visibility, enjoyment])).rows[0].id);
const token = (seed: string) => seed.repeat(64).slice(0, 64);
/** Give someone a phone in a timezone, and say how long ago they were last here. */
const phone = async (person: Person, away = "1 hour", zone = 'UTC') => {
  await pool.query('INSERT INTO push_devices(token,user_id,environment) VALUES($1,$2,$3) ON CONFLICT (token) DO NOTHING', [token(String(person.id).padStart(2, 'a')), person.id, 'sandbox']);
  await pool.query(`UPDATE users SET timezone = $2, last_active_at = CURRENT_TIMESTAMP - $3::interval, quiet_start = 0, quiet_end = 0 WHERE id = $1`, [person.id, zone, away]);
};
const idle = (person: Person, away: string) => pool.query(`UPDATE users SET last_active_at = CURRENT_TIMESTAMP - $2::interval WHERE id = $1`, [person.id, away]);
const recorder = () => { const handed: PushMessage[] = []; const pusher: Pusher = { send: async message => { handed.push(message); return { status: 'sent' }; } }; return { handed, pusher }; };
const list = async (person: Person) => (await get('/notifications', person)).body;
const states = async (person: Person) => (await pool.query('SELECT kind, category, push_state, push_reason FROM notifications WHERE user_id = $1 ORDER BY id', [person.id])).rows;

beforeEach(async () => {
  await pool.query('TRUNCATE users, movies, auth_attempts, moderation_actions RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO movies(id,title,poster_path,tmdb_data) VALUES(10,'First','/a.jpg','{"id":10}'),(11,'Second','/b.jpg','{"id":11}'),(12,'Third','/c.jpg','{"id":12}'),(13,'Fourth','/d.jpg','{"id":13}')`);
});

describe('when a notification may be sent', () => {
  const HOUR = 3_600_000, DAY = 24 * HOUR, now = Date.UTC(2026, 10, 30, 15, 20);
  const base: Situation = { now, localHour: 15, quietStart: 22, quietEnd: 8, lastActive: now - DAY, off: new Set(), history: [] };
  const sent = (category: Category, ago: number, engaged = false): Sent => ({ category, at: now - ago, engaged });

  it('sends what is addressed to you loudly and what Moodie planned quietly', () => {
    expect(decide('recommendation', 'direct', base)).toEqual({ action: 'send', interruption: 'active', relevance: 1 });
    expect(decide('like', 'reactions', base)).toEqual({ action: 'send', interruption: 'passive', relevance: 0.6 });
    expect(decide('comment', 'reactions', base)).toMatchObject({ action: 'send', interruption: 'active' });
    expect(decide('path', 'for_you', base)).toEqual({ action: 'send', interruption: 'passive', relevance: 0.4 });
    expect(decide('waiting', 'return', base)).toMatchObject({ action: 'send', interruption: 'passive', relevance: 0.3 });
  });
  it('never sends a category that was switched off, or anything to someone who is in the app', () => {
    expect(decide('like', 'reactions', { ...base, off: new Set<Category>(['reactions']) })).toEqual({ action: 'skip', reason: 'switched off' });
    expect(decide('recommendation', 'direct', { ...base, lastActive: now - 30_000 })).toEqual({ action: 'skip', reason: 'in the app' });
    expect(decide('recommendation', 'direct', { ...base, lastActive: null })).toMatchObject({ action: 'send' });
  });
  it('caps reactions at three a day and what it plans at one a day and four a week, and never caps what is addressed to you', () => {
    const likes = [sent('reactions', HOUR, true), sent('reactions', 2 * HOUR, true), sent('reactions', 3 * HOUR, true)];
    expect(decide('like', 'reactions', { ...base, history: likes })).toEqual({ action: 'skip', reason: 'enough for one day' });
    expect(decide('like', 'reactions', { ...base, history: likes.slice(1) })).toMatchObject({ action: 'send' });
    expect(decide('path', 'for_you', { ...base, history: [sent('circle', 5 * HOUR, true)] })).toEqual({ action: 'skip', reason: 'enough for one day' });
    const week = [1, 2, 3, 4].map(days => sent('circle', days * DAY + HOUR, true));
    expect(decide('memory', 'for_you', { ...base, history: week })).toEqual({ action: 'skip', reason: 'enough for one week' });
    expect(decide('reply', 'direct', { ...base, history: Array.from({ length: 20 }, (_, i) => sent('direct', i * 60_000)) })).toMatchObject({ action: 'send' });
  });
  it('slows, then pauses, a category that keeps being ignored, and starts again once one is opened', () => {
    const ignored = (count: number, newest: number) => Array.from({ length: count }, (_, i) => sent('circle', newest + i * 2 * DAY));
    expect(decide('circle_response', 'circle', { ...base, history: ignored(2, 2 * DAY) })).toMatchObject({ action: 'send' });
    expect(decide('circle_response', 'circle', { ...base, history: ignored(3, 2 * DAY) })).toEqual({ action: 'skip', reason: 'not being opened' });
    expect(decide('circle_response', 'circle', { ...base, history: ignored(3, 4 * DAY) })).toMatchObject({ action: 'send' });
    expect(fatiguePause(ignored(5, 4 * DAY), 'circle', now)).toBe(10 * DAY);
    // One that was opened resets the count, and another category is unaffected.
    expect(decide('circle_response', 'circle', { ...base, history: [sent('circle', 2 * DAY, true), ...ignored(5, 4 * DAY)] })).toMatchObject({ action: 'send' });
    expect(decide('like', 'reactions', { ...base, history: ignored(5, 2 * DAY) })).toMatchObject({ action: 'send' });
  });
  it('holds everything but your own reminder until quiet hours end, and holds nothing when it does not know where you are', () => {
    expect(inQuietHours(23, 22, 8) && inQuietHours(3, 22, 8) && !inQuietHours(8, 22, 8) && !inQuietHours(12, 22, 8)).toBe(true);
    expect(inQuietHours(14, 13, 15) && !inQuietHours(15, 13, 15) && !inQuietHours(5, 0, 0)).toBe(true);
    const night = decide('recommendation', 'direct', { ...base, localHour: 23 });
    expect(night).toEqual({ action: 'hold', until: now - 20 * 60_000 + 9 * HOUR, reason: 'quiet hours' });
    expect(decide('reminder', 'direct', { ...base, localHour: 23 })).toMatchObject({ action: 'send' });
    expect(decide('recommendation', 'direct', { ...base, localHour: null })).toMatchObject({ action: 'send' });
  });
  it('knows where someone is with Moodie, and asks them back at three, seven, fourteen and thirty days, then stops', () => {
    const person = { now, joined: now - 60 * DAY, lastActive: now - HOUR, diary: 6, following: 2 };
    expect(stageOf(person)).toBe('settled');
    expect(stageOf({ ...person, diary: 0 })).toBe('new');
    expect(stageOf({ ...person, diary: 2 })).toBe('starting');
    expect(stageOf({ ...person, following: 0 })).toBe('starting');
    expect(stageOf({ ...person, lastActive: now - 4 * DAY })).toBe('away');
    expect(stageOf({ ...person, lastActive: now - 40 * DAY })).toBe('gone');
    expect(stageOf({ ...person, lastActive: null, joined: now - 5 * DAY, diary: 0 })).toBe('away');
    expect([returnDue(2.9, 0), returnDue(3, 0), returnDue(6, 1), returnDue(7, 1), returnDue(14, 2), returnDue(30, 3), returnDue(400, 4)]).toEqual([false, true, false, true, true, true, false]);
    expect([targetHour(null), targetHour(3), targetHour(23), targetHour(13)]).toEqual([19, 9, 21, 13]);
    // The usual hour is learned from arrivals: the middle of the busiest stretch, not the last hour seen.
    let counts: number[] = [];
    for (const hour of [20, 21, 21, 22, 8, 21, 7]) counts = noteHour(counts, hour).hours;
    expect(usualHour(counts)).toBe(21);
    expect(usualHour(noteHour(null, 6).hours)).toBe(6);
    expect(usualHour(Array(24).fill(0))).toBeNull();
    const busy = Array(24).fill(0); busy[9] = 40; busy[18] = 10;
    expect(noteHour(busy, 9).hours.slice(9, 10).concat(noteHour(busy, 9).hours[18])).toEqual([20, 5]);
  });
});

describe('the list a person reads', () => {
  it('tells the recipient about a film someone sent, in that person’s words, and marks it read when they open it', async () => {
    const sender = await register('ananya'), reader = await register('reader');
    await follow(reader, sender);
    const sent = await send('/suggestions', sender, { origin: 'sent', movieId: 10, recipientId: reader.id, reason: 'The quiet ending made me think of you.' });
    const inbox = await list(reader);
    expect(inbox.unread).toBe(1);
    expect(inbox.notifications).toEqual([expect.objectContaining({ kind: 'recommendation', category: 'direct', read: false, title: 'ananya thought of you',
      body: 'First. The quiet ending made me think of you.', link: { kind: 'suggestion', id: sent.body.suggestion.id },
      actor: { id: sender.id, username: 'ananya' }, film: { id: 10, title: 'First', poster_path: '/a.jpg' } })]);
    expect((await list(sender)).notifications).toEqual([]);
    expect((await get('/today', reader)).body.notifications).toEqual({ unread: 1 });
    const opened = await send(`/notifications/${inbox.notifications[0].id}/opened`, reader);
    expect(opened.body).toEqual({ unread: 0 });
    expect((await list(reader)).notifications[0].read).toBe(true);
    expect((await send(`/notifications/${inbox.notifications[0].id}/opened`, sender)).status).toBe(404);
    expect((await request(app).get('/api/notifications')).status).toBe(401);
  });

  it('counts several likes as one notification, takes one away when someone unlikes, and never tells you about yourself', async () => {
    const owner = await register('owner'), a = await register('first_fan'), b = await register('second_fan');
    const entry = await respond(owner, 10);
    await send(`/discovery/entries/${entry}/like`, a); await send(`/discovery/entries/${entry}/like`, a);
    await send(`/discovery/entries/${entry}/like`, b); await send(`/discovery/entries/${entry}/like`, owner);
    let inbox = await list(owner);
    expect(inbox.notifications).toEqual([expect.objectContaining({ kind: 'like', title: 'second_fan and 1 other liked your response', body: 'First', count: 2, link: { kind: 'response', id: entry } })]);
    await send(`/discovery/entries/${entry}/like`, b, {}, 'delete');
    inbox = await list(owner);
    expect(inbox.notifications[0]).toMatchObject({ title: 'first_fan liked your response', count: 1 });
    await send(`/discovery/entries/${entry}/like`, a, {}, 'delete');
    expect((await list(owner)).notifications).toEqual([]);
  });

  it('says who followed you and what you share, who commented and what they said, and collects messages', async () => {
    const owner = await register('host'), guest = await register('guest');
    const entry = await respond(owner, 10); await respond(guest, 10);
    await send(`/discovery/people/${owner.id}/follow`, guest);
    await send(`/discovery/entries/${entry}/comments`, guest, { body: 'I felt this too.' });
    await follow(owner, guest);
    const sent = await send('/suggestions', guest, { origin: 'sent', movieId: 11, recipientId: owner.id, reason: 'For you.' });
    const id = sent.body.suggestion.id;
    await send(`/suggestions/${id}/messages`, guest, { body: 'Have you watched it yet?', clientRequestId: '11111111-1111-4111-8111-111111111111' });
    await send(`/suggestions/${id}/messages`, guest, { body: 'No rush.', clientRequestId: '22222222-2222-4222-8222-222222222222' });
    const byKind = Object.fromEntries((await list(owner)).notifications.map((n: { kind: string }) => [n.kind, n]));
    expect(byKind.follow).toMatchObject({ title: 'guest follows you', body: 'You both wrote about First.', link: { kind: 'member', username: 'guest' } });
    expect(byKind.comment).toMatchObject({ title: 'guest commented on First', body: 'I felt this too.' });
    expect(byKind.message).toMatchObject({ title: 'guest on Second', body: '2 new messages.', count: 2 });
    await send(`/discovery/people/${owner.id}/follow`, guest, {}, 'delete');
    expect((await list(owner)).notifications.map((n: { kind: string }) => n.kind).sort()).toEqual(['comment', 'message', 'recommendation']);
    // Reading the newest first, a page at a time.
    const first = await get('/notifications?limit=2', owner);
    expect(first.body.notifications).toHaveLength(2);
    const rest = await get(`/notifications?limit=2&before=${first.body.next}`, owner);
    expect(rest.body.notifications).toHaveLength(1);
    expect(rest.body.next).toBeNull();
    expect((await send('/notifications/read', owner, { ids: [first.body.notifications[0].id] })).body).toEqual({ unread: 2 });
    expect((await send('/notifications/read', owner)).body).toEqual({ unread: 0 });
  });

  it('tells the sender how their pick landed, keeps a spoiler’s words back, and forgets a reply that was taken back', async () => {
    const sender = await register('picker'), watcher = await register('watcher');
    await follow(watcher, sender);
    const id = (await send('/suggestions', sender, { origin: 'sent', movieId: 10, recipientId: watcher.id, reason: 'Watch this.' })).body.suggestion.id;
    const entry = await respond(watcher, 10, 'Private words.', 'private');
    await send(`/suggestions/${id}/reply`, watcher, { entryId: entry, enjoyment: 'loved', note: 'He dies at the end and I wept.', containsSpoilers: true }, 'put');
    expect((await list(sender)).notifications[0]).toMatchObject({ kind: 'reply', title: 'watcher told you how First landed', body: 'Loved it' });
    await send(`/suggestions/${id}/reply`, watcher, { entryId: entry, enjoyment: 'mixed', note: 'A win and a loss at once.' }, 'put');
    const edited = await list(sender);
    expect(edited.notifications).toHaveLength(1);
    expect(edited.notifications[0].body).toBe('Mixed. A win and a loss at once.');
    expect(JSON.stringify(edited)).not.toContain('Private words');
    await send(`/suggestions/${id}/reply`, watcher, {}, 'delete');
    expect((await list(sender)).notifications).toEqual([]);
  });

  it('drops a notification the moment its person is blocked or its response stops being public', async () => {
    const owner = await register('guarded'), fan = await register('fan'), other = await register('other_fan');
    const entry = await respond(owner, 10);
    await send(`/discovery/entries/${entry}/like`, fan);
    await send(`/discovery/people/${owner.id}/follow`, other);
    expect((await list(owner)).notifications).toHaveLength(2);
    await pool.query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES($1,$2)', [other.id, owner.id]);
    expect((await list(owner)).notifications.map((n: { kind: string }) => n.kind)).toEqual(['like']);
    const theirs = await respond(fan, 11);
    await send(`/discovery/entries/${theirs}/like`, owner);
    expect((await list(fan)).notifications).toHaveLength(1);
    await pool.query("INSERT INTO moderation_actions(target_kind,target_id,reason) VALUES('response',$1,'Removed')", [theirs]);
    expect((await list(fan)).notifications).toEqual([]);
    // Nothing is recorded across a block in the first place.
    await send(`/discovery/people/${owner.id}/follow`, other);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = $2', [owner.id, 'follow'])).rows[0].n).toBe(1);
  });

  it('lets a person switch categories off, set quiet hours and say where they are', async () => {
    const person = await register('chooser');
    expect((await get('/notifications/preferences', person)).body).toEqual({ push: true, timezone: null, quiet: { start: 22, end: 8 },
      categories: ['direct', 'reactions', 'circle', 'for_you', 'return'].map(key => ({ key, push: true })) });
    const changed = await send('/notifications/preferences', person, { categories: { return: false, reactions: false }, quiet: { start: 23, end: 7 }, timezone: 'America/New_York' }, 'patch');
    expect(changed.body).toMatchObject({ timezone: 'America/New_York', quiet: { start: 23, end: 7 } });
    expect(changed.body.categories.filter((c: { push: boolean }) => !c.push).map((c: { key: string }) => c.key)).toEqual(['reactions', 'return']);
    expect((await send('/notifications/preferences', person, { categories: { return: true } }, 'patch')).body.categories.find((c: { key: string }) => c.key === 'return').push).toBe(true);
    expect((await send('/notifications/preferences', person, { timezone: 'Mars/Olympus' }, 'patch')).status).toBe(400);
    expect((await send('/notifications/preferences', person, { categories: { adverts: true } }, 'patch')).status).toBe(400);
    expect((await send('/notifications/preferences', person, { quiet: { start: 25, end: 7 } }, 'patch')).status).toBe(400);
    // A phone says where it is when it registers.
    await send('/devices', person, { token: token('f6'), environment: 'sandbox', timezone: 'Asia/Kolkata' }, 'put');
    expect((await get('/notifications/preferences', person)).body.timezone).toBe('Asia/Kolkata');
  });
});

describe('what reaches a phone', () => {
  it('sends a recommendation once, with the count for the icon and where it leads, and nothing a second time', async () => {
    const sender = await register('ananya'), reader = await register('reader');
    await follow(reader, sender);
    const id = (await send('/suggestions', sender, { origin: 'sent', movieId: 10, recipientId: reader.id, reason: 'This one.' })).body.suggestion.id;
    await phone(reader);
    const { handed, pusher } = recorder();
    expect(await deliverNotifications(pusher)).toEqual({ sent: 1, held: 0, skipped: 0, failed: 0 });
    expect(await deliverNotifications(pusher)).toEqual({ sent: 0, held: 0, skipped: 0, failed: 0 });
    const row = (await pool.query('SELECT id FROM notifications WHERE user_id = $1', [reader.id])).rows[0];
    expect(handed).toEqual([{ token: token(String(reader.id).padStart(2, 'a')), environment: 'sandbox', title: 'ananya thought of you', body: 'First. This one.',
      thread: `moodie-${row.id}`, badge: 1, interruption: 'active', relevance: 1, data: { id: Number(row.id), kind: 'recommendation', link: { kind: 'suggestion', id }, film: { id: 10, title: 'First', poster_path: '/a.jpg' } } }]);
    expect(await states(reader)).toEqual([{ kind: 'recommendation', category: 'direct', push_state: 'sent', push_reason: null }]);
  });

  it('keeps a notification in the list and off the phone when its category is off, the person is in the app, has read it, or has no phone', async () => {
    const owner = await register('quiet'), fan = await register('fan'), friend = await register('friend');
    await follow(owner, friend);
    const entries = [await respond(owner, 10), await respond(owner, 11)];
    const { handed, pusher } = recorder();
    await send(`/discovery/entries/${entries[0]}/like`, fan);
    expect(await deliverNotifications(pusher)).toMatchObject({ skipped: 1 });
    expect((await states(owner))[0]).toMatchObject({ push_state: 'skipped', push_reason: NO_DEVICE });
    await phone(owner);
    await send('/notifications/preferences', owner, { categories: { reactions: false } }, 'patch');
    await idle(owner, '1 hour');
    await send(`/discovery/entries/${entries[1]}/like`, fan);
    await deliverNotifications(pusher);
    expect((await states(owner))[1]).toMatchObject({ push_state: 'skipped', push_reason: 'switched off' });
    await send('/suggestions', friend, { origin: 'sent', movieId: 12, recipientId: owner.id, reason: 'One.' });
    await pool.query('UPDATE users SET last_active_at = CURRENT_TIMESTAMP WHERE id = $1', [owner.id]);
    await deliverNotifications(pusher);
    expect((await states(owner))[2]).toMatchObject({ push_state: 'skipped', push_reason: 'in the app' });
    await send('/suggestions', friend, { origin: 'sent', movieId: 13, recipientId: owner.id, reason: 'Two.' });
    await send('/notifications/read', owner);
    await idle(owner, '1 hour');
    await deliverNotifications(pusher);
    expect((await states(owner))[3]).toMatchObject({ push_state: 'skipped', push_reason: 'already read' });
    expect(handed).toEqual([]);
    expect((await list(owner)).notifications).toHaveLength(4);
  });

  it('holds a notification through the night and sends it when quiet hours end', async () => {
    const sender = await register('nightowl'), reader = await register('sleeper');
    await follow(reader, sender);
    await send('/suggestions', sender, { origin: 'sent', movieId: 10, recipientId: reader.id, reason: 'Late thought.' });
    await phone(reader);
    await pool.query('UPDATE users SET quiet_start = 22, quiet_end = 8 WHERE id = $1', [reader.id]);
    const { handed, pusher } = recorder();
    const night = new Date(Date.UTC(2031, 0, 10, 23, 30));
    expect(await deliverNotifications(pusher, night)).toEqual({ sent: 0, held: 1, skipped: 0, failed: 0 });
    const held = (await pool.query('SELECT push_state, push_reason, push_after FROM notifications WHERE user_id = $1', [reader.id])).rows[0];
    expect(held).toMatchObject({ push_state: 'held', push_reason: 'quiet hours' });
    expect(new Date(held.push_after).toISOString()).toBe('2031-01-11T08:00:00.000Z');
    expect(await deliverNotifications(pusher, new Date(Date.UTC(2031, 0, 11, 5, 0)))).toMatchObject({ sent: 0, held: 0 });
    expect(await deliverNotifications(pusher, new Date(Date.UTC(2031, 0, 11, 8, 1)))).toMatchObject({ sent: 1 });
    expect(handed).toHaveLength(1);
  });

  it('sends three reactions in a day and keeps the fourth for the list, forgets a phone that is gone, and skips what no longer applies', async () => {
    const owner = await register('popular'), fan = await register('keen'), gone = await register('gone_fan');
    await phone(owner);
    const { handed, pusher } = recorder();
    for (const movie of [10, 11, 12, 13]) {
      const entry = await respond(owner, movie);
      await send(`/discovery/entries/${entry}/like`, fan);
      await idle(owner, '1 hour');
      await deliverNotifications(pusher);
    }
    expect((await states(owner)).map(row => [row.push_state, row.push_reason])).toEqual([['sent', null], ['sent', null], ['sent', null], ['skipped', 'enough for one day']]);
    expect(handed.map(message => message.interruption)).toEqual(['passive', 'passive', 'passive']);
    // A blocked person's follow is skipped at delivery, and a phone Apple says is gone is forgotten.
    await send(`/discovery/people/${owner.id}/follow`, gone);
    await pool.query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES($1,$2)', [gone.id, owner.id]);
    await deliverNotifications(pusher);
    expect((await states(owner)).slice(-1)[0]).toMatchObject({ kind: 'follow', push_state: 'skipped', push_reason: NO_LONGER_APPLIES });
    await pool.query('UPDATE notifications SET push_state = $2 WHERE user_id = $1 AND kind = $3', [owner.id, 'pending', 'like']);
    await pool.query("UPDATE notifications SET push_sent_at = NULL WHERE user_id = $1", [owner.id]);
    await deliverNotifications({ send: async () => ({ status: 'gone' }) });
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM push_devices WHERE user_id = $1', [owner.id])).rows[0].n).toBe(0);
  });
});

describe('what Moodie plans on its own', () => {
  const plan = (now = new Date()) => planAll(now, true);
  const kinds = async (person: Person) => (await pool.query('SELECT kind, category FROM notifications WHERE user_id = $1 ORDER BY id', [person.id])).rows.map(row => `${row.category}/${row.kind}`);

  it('plans nothing for someone it cannot reach, cannot place, or has nothing real to tell', async () => {
    const nowhere = await register('nowhere'), nophone = await register('nophone'), nothing = await register('nothing');
    await phone(nowhere, '5 days'); await pool.query('UPDATE users SET timezone = NULL WHERE id = $1', [nowhere.id]);
    await pool.query("UPDATE users SET timezone = 'UTC', last_active_at = CURRENT_TIMESTAMP - INTERVAL '5 days' WHERE id = $1", [nophone.id]);
    await phone(nothing, '5 days'); await respond(nothing, 10);
    expect((await plan()).planned).toEqual({});
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM notifications')).rows[0].n).toBe(0);
  });

  it('shows someone who joined yesterday where to start, once', async () => {
    const newcomer = await register('newcomer'), a = await register('writer_a'), b = await register('writer_b');
    await respond(a, 10); await respond(b, 10); await respond(a, 11);
    await phone(newcomer, '30 hours');
    expect((await plan()).planned).toEqual({ start: 1 });
    expect((await list(newcomer)).notifications[0]).toMatchObject({ kind: 'start', category: 'return', title: 'Seen any of these?', link: { kind: 'starter' } });
    expect((await list(newcomer)).notifications[0].body).toContain('First and Second');
    await idle(newcomer, '54 hours');
    expect((await plan()).planned).toEqual({});
  });

  it('tells someone using Moodie that friends answered today’s question, and a year later reminds them of a film', async () => {
    const person = await register('regular'), friend = await register('answerer');
    await follow(person, friend);
    for (const movie of [10, 11, 12, 13]) await respond(person, movie);
    await phone(person, '6 hours');
    const today = new Date().toISOString().slice(0, 10);
    await send('/daily/answer', friend, { day: today, movieId: 10 }, 'put');
    expect((await plan()).planned).toEqual({ question_answers: 1 });
    const said = (await list(person)).notifications[0];
    expect(said).toMatchObject({ kind: 'question_answers', category: 'circle', title: 'Today’s question', link: { kind: 'daily', day: today } });
    expect(said.body).toMatch(/^answerer has answered\. .+/);
    // Already told today: nothing more, however often the planner runs.
    await idle(person, '6 hours');
    expect((await plan()).planned).toEqual({});
    // Another day, with a viewing exactly a year old.
    await pool.query("UPDATE diary_entries SET watched_on = (CURRENT_DATE - INTERVAL '1 year')::date WHERE user_id = $1 AND movie_id = 10", [person.id]);
    await pool.query("UPDATE notifications SET push_state = 'sent', push_sent_at = CURRENT_TIMESTAMP - INTERVAL '2 days', read_at = CURRENT_TIMESTAMP WHERE user_id = $1", [person.id]);
    await pool.query('DELETE FROM daily_answers');
    expect((await plan()).planned).toEqual({ memory: 1 });
    expect((await list(person)).notifications[0]).toMatchObject({ kind: 'memory', category: 'for_you', title: 'A year ago today', body: 'You watched First. Loved it.' });
  });

  it('offers a film through a person with the reason, to someone who has been quiet for two days', async () => {
    const person = await register('quiet_one'), friend = await register('clara');
    await follow(person, friend);
    for (const movie of [10, 11, 12]) await respond(person, movie);
    await respond(friend, 10); const loved = await respond(friend, 13, 'I walked home the long way.');
    await pool.query("UPDATE users SET created_at = CURRENT_TIMESTAMP - INTERVAL '20 days' WHERE id = $1", [person.id]);
    await pool.query("UPDATE diary_entries SET created_at = CURRENT_TIMESTAMP - INTERVAL '5 days'");
    await pool.query("INSERT INTO diary_entries(user_id,movie_id,note,visibility,happy) VALUES($1,14,'x','private',1)", [person.id]).catch(() => undefined);
    await pool.query("INSERT INTO movies(id,title) VALUES(14,'Fifth') ON CONFLICT DO NOTHING");
    await pool.query("INSERT INTO diary_entries(user_id,movie_id,note,visibility,happy) VALUES($1,14,'x','private',1)", [person.id]);
    await phone(person, '50 hours');
    expect((await plan()).planned).toEqual({ path: 1 });
    expect((await list(person)).notifications[0]).toMatchObject({ kind: 'path', category: 'for_you', title: 'clara loved Fourth',
      link: { kind: 'film', id: 13 }, actor: { id: friend.id, username: 'clara' } });
    expect((await list(person)).notifications[0].body).toContain('I walked home the long way.');
    expect((await pool.query('SELECT entry_id FROM notifications WHERE user_id = $1', [person.id])).rows[0].entry_id).toBe(loved);
  });

  it('asks someone back with what is really waiting, at three days and again at seven, and stops after four unanswered', async () => {
    const away = await register('wanderer'), a = await register('ananya'), b = await register('hiro');
    await follow(away, a); await follow(away, b);
    await respond(away, 10);
    await send('/suggestions', a, { origin: 'sent', movieId: 11, recipientId: away.id, reason: 'For a quiet night.' });
    await send('/suggestions', b, { origin: 'sent', movieId: 12, recipientId: away.id, reason: 'You will laugh.' });
    await pool.query('DELETE FROM notifications');
    const { handed, pusher } = recorder();
    await phone(away, '2 days');
    expect((await plan()).planned).toEqual({});
    await idle(away, '3 days 1 hour');
    expect((await plan()).planned).toEqual({ waiting: 1 });
    expect(await kinds(away)).toEqual(['return/waiting']);
    await deliverNotifications(pusher);
    expect(handed[0]).toMatchObject({ title: '2 films are waiting for you', body: 'From hiro and ananya.', interruption: 'passive', relevance: 0.3 });
    // Still three days away: the next is not due until seven.
    expect((await plan()).planned).toEqual({});
    // Seven, fourteen and thirty days: each asks once, with something else that is real if the first was used.
    const sentAt = (days: number) => pool.query(`UPDATE notifications SET push_sent_at = CURRENT_TIMESTAMP - $2::interval WHERE user_id = $1 AND push_state = 'sent' AND push_sent_at > CURRENT_TIMESTAMP - INTERVAL '1 hour'`, [away.id, `${days} days`]);
    let marks = 1;
    for (const [days, since] of [[7, 4], [14, 7], [30, 16]] as const) {
      await sentAt(since);
      await respond(a, 13 - marks % 2, `Written while you were away ${days}.`);
      await idle(away, `${days} days 1 hour`);
      const planned = (await plan()).planned;
      expect(Object.values(planned)).toEqual([1]);
      await deliverNotifications(pusher);
      marks++;
    }
    expect(handed).toHaveLength(4);
    expect((await kinds(away)).every(kind => kind.startsWith('return/'))).toBe(true);
    // Four unanswered: Moodie stops, however long they stay away and whatever happens.
    await sentAt(40);
    await respond(b, 10, 'More while you were away.');
    await idle(away, '90 days');
    expect((await plan()).planned).toEqual({});
    // They come back on their own; the count starts again the next time they leave.
    await pool.query("UPDATE users SET last_active_at = CURRENT_TIMESTAMP - INTERVAL '4 days' WHERE id = $1", [away.id]);
    await pool.query("UPDATE notifications SET read_at = CURRENT_TIMESTAMP, push_sent_at = CURRENT_TIMESTAMP - INTERVAL '10 days' WHERE user_id = $1", [away.id]);
    expect(Object.values((await plan()).planned)).toEqual([1]);
  });

  it('waits for the hour a person usually opens Moodie, and respects a category they switched off', async () => {
    const person = await register('punctual'), friend = await register('poster');
    await follow(person, friend);
    await respond(person, 10);
    await send('/suggestions', friend, { origin: 'sent', movieId: 11, recipientId: person.id, reason: 'Soon.' });
    await pool.query('DELETE FROM notifications');
    await phone(person, '4 days');
    await pool.query('UPDATE users SET usual_hour = 13, active_hours = $2::smallint[] WHERE id = $1', [person.id, Array.from({ length: 24 }, (_, hour) => hour === 13 ? 9 : 0)]);
    expect((await planAll(new Date(Date.UTC(2031, 5, 1, 9, 30)))).planned).toEqual({});
    await send('/notifications/preferences', person, { categories: { return: false } }, 'patch');
    await idle(person, '4 days');
    expect((await planAll(new Date(Date.UTC(2031, 5, 1, 13, 5)))).planned).toEqual({});
    await send('/notifications/preferences', person, { categories: { return: true } }, 'patch');
    await idle(person, '4 days');
    expect((await planAll(new Date(Date.UTC(2031, 5, 1, 13, 5)))).planned).toEqual({ waiting: 1 });
  });

  it('records a reminder that has come due for its owner, phone or not, and sends it even at night', async () => {
    const sender = await register('reminded_by'), person = await register('reminded');
    await follow(person, sender);
    const id = (await send('/suggestions', sender, { origin: 'sent', movieId: 10, recipientId: person.id, reason: 'Tonight?' })).body.suggestion.id;
    await pool.query('DELETE FROM notifications');
    await pool.query("UPDATE film_suggestions SET remind_at = CURRENT_TIMESTAMP - INTERVAL '5 minutes' WHERE id = $1", [id]);
    expect((await planAll()).reminders).toBe(1);
    expect((await planAll()).reminders).toBe(0);
    expect((await list(person)).notifications[0]).toMatchObject({ kind: 'reminder', title: 'You asked to be reminded: First', body: 'From reminded_by. Tonight?' });
    await phone(person);
    await pool.query('UPDATE users SET quiet_start = 0, quiet_end = 23 WHERE id = $1', [person.id]);
    const { handed, pusher } = recorder();
    await deliverNotifications(pusher, new Date(Date.UTC(2031, 0, 10, 3, 0)));
    expect(handed).toHaveLength(1);
  });
});
