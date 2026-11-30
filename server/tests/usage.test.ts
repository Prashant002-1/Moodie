import { readFileSync } from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../src/app';
import pool from '../src/config/database';
import { definitions, eventNames } from '../src/analytics/events';
import { computeDay, computeRecent, dayString, daysBefore, totalsFor } from '../src/analytics/metrics';
import { holdoutPercent, inHoldout } from '../src/notifications/holdout';
import { planAll } from '../src/notifications/planner';
import { allTables, coveredTables, notPersonal } from '../src/services/accountExport';
import { purgeExpired } from '../src/services/upkeep';
import { settled } from '../src/services/background';

type Person = { id: number; username: string; cookie: string };
const call = (method: 'get' | 'post' | 'patch' | 'delete', url: string, p: Person, headers: Record<string, string> = {}) => {
  const r = request(app)[method](`/api${url}`).set('Cookie', p.cookie).set('X-Moodie-Request', '1');
  for (const [key, value] of Object.entries(headers)) r.set(key, value);
  return r;
};
const register = async (username: string): Promise<Person> => {
  const result = await request(app).post('/api/auth/register').set('X-Moodie-Request', '1').send({ username, email: `${username}@example.test`, password: 'usage-test-password', acceptTerms: true, confirmAge: true });
  expect(result.status).toBe(201);
  return { id: Number(result.body.user.id), username, cookie: result.headers['set-cookie'][0].split(';')[0] };
};
const until = async (sql: string, params: unknown[], want: number) => {
  for (let i = 0; i < 40; i++) {
    const n = Number((await pool.query(sql, params as any[])).rows[0].n);
    if (n === want) return n;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  return Number((await pool.query(sql, params as any[])).rows[0].n);
};
const days = (p: Person) => until('SELECT COUNT(*)::int AS n FROM active_days WHERE user_id = $1', [p.id], 1);
const idle = (p: Person) => pool.query("UPDATE users SET last_active_at = CURRENT_TIMESTAMP - INTERVAL '1 hour' WHERE id = $1", [p.id]);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const event = (n: number, name: string, properties: object, at = new Date()) => ({ id: uuid(n), name, at: at.toISOString(), properties });
const choose = (p: Person, usageAnalytics: 'on' | 'off') => call('patch', '/auth/preferences', p).send({ usageAnalytics });

beforeEach(async () => {
  await pool.query('TRUNCATE users, movies, auth_attempts, moderation_actions, metrics_daily RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO movies(id,title,tmdb_data) VALUES(10,'First','{"id":10}'),(11,'Second','{"id":11}')`);
  delete process.env.NOTIFICATION_HOLDOUT_PERCENT;
});

describe('the days a person used Moodie', () => {
  it('counts a day once for each app, says which app, and does not count how often', async () => {
    const person = await register('counted');
    await call('get', '/auth/me', person, { 'X-Moodie-Client': 'ios/1.2.0' });
    expect(await days(person)).toBe(1);
    await idle(person);
    await call('get', '/auth/me', person, { 'X-Moodie-Client': 'ios/1.2.0' });
    await idle(person);
    await call('get', '/auth/me', person, { 'User-Agent': 'Mozilla/5.0' });
    expect(await until('SELECT COUNT(*)::int AS n FROM active_days WHERE user_id = $1', [person.id], 2)).toBe(2);
    const rows = (await pool.query("SELECT to_char(day, 'YYYY-MM-DD') AS day, platform FROM active_days WHERE user_id = $1 ORDER BY platform", [person.id])).rows;
    expect(rows).toEqual([{ day: dayString(new Date()), platform: 'ios' }, { day: dayString(new Date()), platform: 'web' }]);
  });

  it('counts nothing for a browser that sends the privacy signal, or for a person who said no, and deletes what it held', async () => {
    const signalled = await register('signalled'), objector = await register('objector');
    await call('get', '/auth/me', signalled, { 'Sec-GPC': '1' });
    await call('get', '/auth/me', objector);
    expect(await days(objector)).toBe(1);
    const said = await choose(objector, 'off');
    expect(said.body.user.usage_analytics).toBe('off');
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM active_days')).rows[0].n).toBe(0);
    await idle(objector); await idle(signalled);
    await call('get', '/auth/me', objector);
    await call('get', '/auth/me', signalled, { 'Sec-GPC': '1' });
    await settled();
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM active_days')).rows[0].n).toBe(0);
    expect((await pool.query('SELECT usage_analytics_at IS NOT NULL AS dated FROM users WHERE id = $1', [objector.id])).rows[0].dated).toBe(true);
  });
});

describe('what the app may report', () => {
  it('keeps nothing until the person agrees, and tells the app so', async () => {
    const person = await register('undecided');
    expect((await call('get', '/auth/me', person)).body.user.usage_analytics).toBe('unset');
    const sent = await call('post', '/events', person).send({ events: [event(1, 'screen_viewed', { screen: 'home' })] });
    expect(sent.body).toEqual({ recording: false, accepted: 0 });
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM usage_events')).rows[0].n).toBe(0);
    expect((await request(app).post('/api/events').set('X-Moodie-Request', '1').send({ events: [] })).status).toBe(401);
  });

  it('keeps only what is on the list, once, and nothing a person wrote', async () => {
    const person = await register('agreed');
    await choose(person, 'on');
    const now = new Date();
    const sent = await call('post', '/events', person, { 'X-Moodie-Client': 'ios/1.2.0' }).send({ session: 'abcdefgh1234', events: [
      event(1, 'screen_viewed', { screen: 'home' }),
      event(2, 'path_acted', { action: 'saved', surface: 'home', reason: 'shared', position: 0 }),
      event(2, 'path_acted', { action: 'saved', surface: 'home', reason: 'shared', position: 0 }),
      event(3, 'search_done', { kind: 'films', found: true, query: 'a film I typed' }),
      event(4, 'made_up_event', { anything: 'at all' }),
      event(5, 'screen_viewed', { screen: 'a screen that does not exist' }),
      event(6, 'screen_viewed', { screen: 'home' }, new Date(now.getTime() + 3_600_000)),
      event(7, 'screen_viewed', { screen: 'home' }, new Date(now.getTime() - 9 * 86_400_000)),
      event(8, 'notification_permission_answered', { asked_after: 'recommendation', result: 'granted' }, new Date(now.getTime() - 86_400_000)),
    ] });
    expect(sent.body).toEqual({ recording: true, accepted: 4 });
    const kept = (await pool.query('SELECT name, properties, platform, app_version, session_id FROM usage_events ORDER BY id')).rows;
    expect(kept).toEqual([
      { name: 'screen_viewed', properties: { screen: 'home' }, platform: 'ios', app_version: '1.2.0', session_id: 'abcdefgh1234' },
      { name: 'path_acted', properties: { action: 'saved', surface: 'home', reason: 'shared', position: 0 }, platform: 'ios', app_version: '1.2.0', session_id: 'abcdefgh1234' },
      { name: 'notification_permission_answered', properties: { asked_after: 'recommendation', result: 'granted' }, platform: 'ios', app_version: '1.2.0', session_id: 'abcdefgh1234' },
    ]);
    expect((await call('post', '/events', person).send({ events: 'no' })).status).toBe(400);
    expect((await call('post', '/events', person).send({ events: Array.from({ length: 51 }, (_, i) => event(100 + i, 'screen_viewed', { screen: 'home' })) })).status).toBe(400);
    // Changing their mind deletes it.
    await choose(person, 'off');
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM usage_events')).rows[0].n).toBe(0);
    expect((await call('post', '/events', person).send({ events: [event(9, 'screen_viewed', { screen: 'home' })] })).body).toEqual({ recording: false, accepted: 0 });
  });

  it('has no event that can carry free text, a film, a person or a device', () => {
    expect(eventNames.length).toBeLessThanOrEqual(20);
    for (const name of eventNames) {
      expect(name).toMatch(/^[a-z]+(_[a-z]+)+$/);
      const shape = (definitions[name] as any).shape as Record<string, any>;
      for (const [key, field] of Object.entries(shape)) {
        const inner = field._def.typeName === 'ZodOptional' ? field._def.innerType : field;
        expect(['ZodEnum', 'ZodBoolean', 'ZodNumber']).toContain(inner._def.typeName);
        expect(key).not.toMatch(/id$|name|title|text|query|token|device|email/);
      }
      expect((definitions[name] as any).safeParse({ ...Object.fromEntries(Object.keys(shape).map(key => [key, 'x'])), extra: 1 }).success).toBe(false);
    }
  });
});

describe('the published list of events', () => {
  it('is the list the server keeps, name for name and value for value', () => {
    const contract = JSON.parse(readFileSync(path.resolve(__dirname, '../../docs/api/account.openapi.json'), 'utf8'));
    const published = Object.fromEntries(contract.components.schemas.UsageEvent.oneOf.map((variant: any) => [variant.properties.name.enum[0], variant.properties.properties]));
    expect(Object.keys(published).sort()).toEqual([...eventNames].sort());
    for (const name of eventNames) {
      const shape = (definitions[name] as any).shape as Record<string, any>;
      expect(Object.keys(published[name].properties).sort()).toEqual(Object.keys(shape).sort());
      expect([...published[name].required].sort()).toEqual(Object.keys(shape).filter(key => shape[key]._def.typeName !== 'ZodOptional').sort());
      for (const [key, field] of Object.entries(shape)) {
        const inner = field._def.typeName === 'ZodOptional' ? field._def.innerType : field;
        if (inner._def.typeName === 'ZodEnum') expect(published[name].properties[key].enum).toEqual(inner._def.values);
      }
    }
  });
});

describe('totals for a day', () => {
  it('counts accounts, use, retention, what people made and what became of notifications', async () => {
    const now = new Date(), today = dayString(now), yesterday = daysBefore(today, 1);
    const a = await register('early'), b = await register('second'), c = await register('third'), d = await register('declined'), e = await register('today_one');
    // Four joined yesterday; one of them objected. One joined today.
    await pool.query("UPDATE users SET created_at = $2::date + INTERVAL '10 hours' WHERE id = ANY($1::int[])", [[a.id, b.id, c.id, d.id], yesterday]);
    await pool.query("UPDATE users SET usage_analytics = 'off' WHERE id = $1", [d.id]);
    await pool.query("UPDATE users SET usage_analytics = 'on' WHERE id = $1", [a.id]);
    await pool.query('DELETE FROM active_days');
    for (const [person, day, platform] of [[a, yesterday, 'ios'], [b, yesterday, 'ios'], [c, yesterday, 'web'], [a, today, 'ios'], [a, today, 'web'], [b, today, 'ios'], [e, today, 'ios']] as const) {
      await pool.query('INSERT INTO active_days(user_id, day, platform) VALUES ($1, $2::date, $3)', [person.id, day, platform]);
    }
    const stamp = `'${yesterday}'::date + INTERVAL '11 hours'`;
    await pool.query(`INSERT INTO diary_entries(user_id,movie_id,note,visibility,happy,created_at) VALUES ($1,10,'x','public',1,${stamp}), ($2,10,'y','private',1,${stamp}), ($1,11,'late','public',1,'${today}'::date + INTERVAL '11 hours')`, [a.id, b.id]);
    await pool.query(`INSERT INTO follows(follower_id,followed_id,created_at) VALUES ($1,$2,${stamp})`, [b.id, a.id]);
    await pool.query(`INSERT INTO film_suggestions(sender_id,recipient_id,movie_id,origin,reason,created_at) VALUES ($1,$2,11,'sent','why',${stamp})`, [a.id, b.id]);
    await pool.query(`INSERT INTO notifications(user_id,kind,category,dedupe_key,created_at,push_state,push_sent_at,opened_at,read_at,push_reason) VALUES
      ($1,'recommendation','direct','k1',${stamp},'sent',${stamp},${stamp},${stamp},NULL), ($1,'like','reactions','k2',${stamp},'sent',${stamp},NULL,NULL,NULL),
      ($2,'like','reactions','k3',${stamp},'skipped',NULL,NULL,NULL,'switched off'), ($2,'path','for_you','k4',${stamp},'sent',${stamp},NULL,${stamp},NULL)`, [b.id, a.id]);
    await pool.query(`INSERT INTO notification_preferences(user_id,category,push,updated_at) VALUES ($1,'reactions',FALSE,${stamp})`, [a.id]);
    await pool.query(`INSERT INTO usage_events(user_id,client_id,name,properties,platform,occurred_at) VALUES ($1,$2,'screen_viewed','{"screen":"home"}','ios',${stamp})`, [a.id, uuid(1)]);

    const y = Object.fromEntries((await computeDay(yesterday, now)).map(([metric, dimension, value]) => [dimension ? `${metric}:${dimension}` : metric, value]));
    expect(y).toMatchObject({ 'accounts.total': 4, 'accounts.new': 4, 'active.day': 3, 'active.day.platform:ios': 2, 'active.day.platform:web': 1, 'active.week': 3, 'active.month': 3, 'active.stickiness': 1,
      'responses.created:public': 1, 'responses.created:private': 1, 'follows.made': 1, 'recommendations.sent': 1,
      'notifications.recorded:like': 2, 'notifications.sent:recommendation': 1, 'notifications.sent:like': 1, 'notifications.sent:path': 1,
      'notifications.opened:recommendation': 1, 'notifications.read:path': 1, 'notifications.not_sent:switched off': 1, 'notifications.switched_off:reactions': 1, 'events:screen_viewed': 1 });
    expect(y['notifications.opened:like']).toBeUndefined();
    expect(y['retention.d1']).toBeUndefined();

    const t = Object.fromEntries((await computeDay(today, now)).map(([metric, dimension, value]) => [dimension ? `${metric}:${dimension}` : metric, value]));
    // Of the three who joined yesterday and did not object, two came back today. The one who objected is in no cohort.
    expect(t).toMatchObject({ 'accounts.total': 5, 'accounts.new': 1, 'active.day': 3, 'active.week': 4, 'retention.d1.cohort': 3, 'first_day.cohort': 4, 'first_day.responded': 0.5, 'first_day.followed': 0.25,
      'measuring.choice:on': 1, 'measuring.choice:off': 1, 'measuring.choice:unset': 3, 'active.five_days': 0 });
    expect(t['retention.d1']).toBeCloseTo(2 / 3);
    expect(t['active.stickiness']).toBeCloseTo(3 / 4);
    expect(Object.keys(t).filter(key => key.startsWith('people.stage')).length).toBeGreaterThan(0);

    // Stored, replaceable, and readable back; nothing in the table is about a person.
    expect(await computeRecent(1, now)).toBeGreaterThan(20);
    await computeRecent(1, now);
    const stored = await totalsFor(3, now);
    expect(stored[yesterday]['active.day']).toBe(3);
    expect(stored[today]['retention.d1.cohort']).toBe(3);
    const columns = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'metrics_daily' ORDER BY column_name")).rows.map(row => row.column_name);
    expect(columns).toEqual(['computed_at', 'day', 'dimension', 'metric', 'value']);
  });

  it('holds the same share of people back from planned notifications when asked to, and nobody otherwise', async () => {
    expect(holdoutPercent()).toBe(0);
    expect(Array.from({ length: 500 }, (_, i) => inHoldout(i + 1)).some(Boolean)).toBe(false);
    process.env.NOTIFICATION_HOLDOUT_PERCENT = '20';
    const held = Array.from({ length: 2000 }, (_, i) => inHoldout(i + 1));
    expect(held.filter(Boolean).length / 2000).toBeGreaterThan(0.17);
    expect(held.filter(Boolean).length / 2000).toBeLessThan(0.23);
    expect(Array.from({ length: 2000 }, (_, i) => inHoldout(i + 1))).toEqual(held);
    // Someone held back is planned nothing; someone not held back, in the same position, is.
    const writer = await register('writer');
    await pool.query("INSERT INTO diary_entries(user_id,movie_id,note,visibility,happy) VALUES ($1,10,'x','public',1)", [writer.id]);
    const people: Person[] = [];
    for (let i = 0; i < 8; i++) people.push(await register(`newcomer_${i}`));
    for (const person of people) {
      await pool.query('INSERT INTO push_devices(token,user_id,environment) VALUES($1,$2,$3)', [String(person.id).padStart(64, 'a'), person.id, 'sandbox']);
      await pool.query("UPDATE users SET timezone = 'UTC', last_active_at = CURRENT_TIMESTAMP - INTERVAL '30 hours', quiet_start = 0, quiet_end = 0 WHERE id = $1", [person.id]);
    }
    const heldBack = people.filter(person => inHoldout(person.id));
    expect((await planAll(new Date(), true)).planned.start ?? 0).toBe(people.length - heldBack.length);
    const told = (await pool.query('SELECT DISTINCT user_id FROM notifications')).rows.map(row => Number(row.user_id));
    expect(told.some(id => heldBack.some(person => person.id === id))).toBe(false);
    process.env.NOTIFICATION_HOLDOUT_PERCENT = '90';
    expect(holdoutPercent()).toBe(50);
  });
});

describe('a person’s own copy, and how long things are kept', () => {
  it('gives a person everything held about them and nothing held about anyone else', async () => {
    const me = await register('owner'), friend = await register('friend'), stranger = await register('stranger');
    await choose(me, 'on');
    await pool.query("INSERT INTO diary_entries(user_id,movie_id,note,visibility,happy) VALUES ($1,10,'My private words.','private',1), ($2,10,'Their private words.','private',1)", [me.id, friend.id]);
    await pool.query('INSERT INTO follows(follower_id,followed_id) VALUES ($1,$2), ($2,$1)', [me.id, friend.id]);
    await call('post', '/suggestions', friend).send({ origin: 'sent', movieId: 11, recipientId: me.id, reason: 'Thought of you.' });
    await call('post', '/events', me).send({ events: [event(1, 'screen_viewed', { screen: 'home' })] });
    await call('patch', '/notifications/preferences', me).send({ categories: { return: false }, timezone: 'Europe/London' });
    await pool.query("INSERT INTO push_devices(token,user_id,environment) VALUES ($1,$2,'sandbox')", ['c'.repeat(58) + 'abc123', me.id]);
    await pool.query("INSERT INTO moderation_reports(reporter_id,target_kind,target_id,reason) VALUES ($1,'person',$2,'spam'), ($2,'person',$1,'spam')", [me.id, stranger.id]);
    await pool.query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES ($1,$2)', [stranger.id, me.id]);

    const result = await call('get', '/auth/export', me);
    expect(result.status).toBe(200);
    expect(result.headers['content-disposition']).toContain('moodie-owner.json');
    expect(result.headers['cache-control']).toBe('no-store');
    const data = result.body, text = JSON.stringify(data);
    expect(data.account).toMatchObject({ username: 'owner', email: 'owner@example.test', usage_analytics: 'on', timezone: 'Europe/London' });
    expect(text).not.toMatch(/password_hash|recovery_hash|token_hash/);
    expect(data.diary_entries).toHaveLength(1);
    expect(text).toContain('My private words.');
    expect(text).not.toContain('Their private words.');
    expect(data.film_suggestions).toEqual([expect.objectContaining({ recipient_id: me.id, sender_id: friend.id, reason: 'Thought of you.' })]);
    expect(data.notifications).toEqual([expect.objectContaining({ kind: 'recommendation', actor_id: friend.id })]);
    expect(data.notification_preferences).toEqual([expect.objectContaining({ category: 'return', push: false })]);
    expect(data.usage_events).toEqual([expect.objectContaining({ name: 'screen_viewed' })]);
    expect(data.active_days.length).toBeGreaterThan(0);
    expect(data.push_devices).toEqual([expect.objectContaining({ token: '…abc123' })]);
    expect(data.sessions).toEqual([expect.not.objectContaining({ token_hash: expect.anything() })]);
    // Their own report is theirs; a report about them is not shown, and neither is the name of someone who blocked them.
    expect(data.moderation_reports).toEqual([expect.objectContaining({ reporter_id: me.id, target_id: stranger.id })]);
    expect(data.people).toEqual({ [friend.id]: 'friend' });
    expect(data.films).toEqual({ 10: 'First', 11: 'Second' });
    expect((await request(app).get('/api/auth/export')).status).toBe(401);
  });

  it('accounts for every table: each is in the copy or is declared to hold nothing about a person', async () => {
    const covered = await coveredTables();
    const unaccounted = (await allTables()).filter(table => !covered.has(table) && !notPersonal.has(table));
    expect(unaccounted).toEqual([]);
    for (const table of notPersonal) expect(covered.has(table)).toBe(false);
  });

  it('deletes what has passed its keeping time and nothing else, and everything when the account goes', async () => {
    const person = await register('kept'), other = await register('other');
    const add = async (months: string) => {
      await pool.query(`INSERT INTO usage_events(user_id,client_id,name,platform,occurred_at) VALUES ($1,gen_random_uuid(),'screen_viewed','ios',CURRENT_TIMESTAMP - $2::interval)`, [person.id, months]);
      await pool.query(`INSERT INTO active_days(user_id,day,platform) VALUES ($1,(CURRENT_DATE - $2::interval)::date,'ios') ON CONFLICT DO NOTHING`, [person.id, months]);
    };
    await pool.query('DELETE FROM active_days');
    await add('14 months'); await add('12 months'); await add('1 day');
    await pool.query(`INSERT INTO notifications(user_id,kind,category,dedupe_key,updated_at,read_at) VALUES
      ($1,'like','reactions','old-read',CURRENT_TIMESTAMP - INTERVAL '100 days',CURRENT_TIMESTAMP), ($1,'like','reactions','old-unread',CURRENT_TIMESTAMP - INTERVAL '100 days',NULL),
      ($1,'like','reactions','ancient',CURRENT_TIMESTAMP - INTERVAL '200 days',NULL), ($1,'like','reactions','new',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, [person.id]);
    await pool.query(`INSERT INTO push_devices(token,user_id,environment,seen_at) VALUES ($1,$3,'sandbox',CURRENT_TIMESTAMP - INTERVAL '200 days'), ($2,$3,'sandbox',CURRENT_TIMESTAMP)`, ['a'.repeat(64), 'b'.repeat(64), person.id]);
    const removed = await purgeExpired();
    expect(removed).toMatchObject({ usage_events: 1, active_days: 1, notifications: 2, push_devices: 1 });
    expect((await pool.query('SELECT dedupe_key FROM notifications ORDER BY dedupe_key')).rows.map(row => row.dedupe_key)).toEqual(['new', 'old-unread']);
    expect(await purgeExpired()).toMatchObject({ usage_events: 0, active_days: 0, notifications: 0, push_devices: 0 });

    const gone = await call('delete', '/auth/account', person).send({ password: 'usage-test-password' });
    expect(gone.status).toBe(204);
    for (const table of ['usage_events', 'active_days', 'notifications', 'push_devices']) {
      expect((await pool.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE user_id = $1`, [person.id])).rows[0].n).toBe(0);
    }
    expect(other.id).toBeGreaterThan(0);
  });
});
