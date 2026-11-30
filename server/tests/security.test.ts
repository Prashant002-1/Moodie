import { readFileSync } from 'fs';
import path from 'path';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../src/app';
import pool from '../src/config/database';
import { newSession } from '../src/services/sessionService';

let cookie: string;
beforeAll(async () => {
  const user = await pool.query("INSERT INTO users (email, username, password_hash) VALUES ('security@example.test','security','unused') RETURNING id");
  cookie = `moodie_session=${await newSession(user.rows[0].id)}`;
});
const post = (path: string) => request(app).post(path).set('Cookie', cookie).set('X-Moodie-Request', '1');
const emotions = { neutral: 0, happy: 1, sad: 0, angry: 0, fearful: 0, disgusted: 0, surprised: 0 };

describe('Account and request boundaries', () => {
  it('rejects a legacy demo JWT even when its signature is valid', async () => {
    const response = await request(app).get('/api/diary').set('Authorization', `Bearer ${jwt.sign({ id: 1 }, 'emotionflix-local-development-secret')}`);
    expect(response.status).toBe(401);
  });
  it('rejects missing, invalid, and expired sessions', async () => {
    expect((await request(app).get('/api/diary')).status).toBe(401);
    expect((await request(app).get('/api/diary').set('Cookie', 'moodie_session=invalid')).status).toBe(401);
    const token = await newSession(1);
    await pool.query('UPDATE sessions SET expires_at = CURRENT_TIMESTAMP - INTERVAL \'1 second\' WHERE token_hash = $1', [require('../src/services/sessionService').hashToken(token)]);
    expect((await request(app).get('/api/diary').set('Cookie', `moodie_session=${token}`)).status).toBe(401);
  });
  it('requires the same-origin mutation header and rejects cross-site requests', async () => {
    expect((await request(app).post('/api/auth/logout').set('Cookie', cookie)).status).toBe(403);
    expect((await post('/api/auth/logout').set('Sec-Fetch-Site', 'cross-site')).status).toBe(403);
  });
  it('rejects incomplete, zero-feeling, and invalid-date diary records', async () => {
    for (const body of [{ movieId: 12 }, { movieId: 12, watchedOn: '2026-07-10', emotions: { ...emotions, happy: 0 } }, { movieId: 12, watchedOn: '2026-02-30', emotions }]) {
      expect((await post('/api/diary').send(body)).status).toBe(400);
    }
  });
  it('rejects invalid photo bytes, oversized payloads, and malformed JSON', async () => {
    expect((await post('/api/diary').send({ movieId: 12, watchedOn: '2026-07-10', emotions, expressionImage: 'data:image/png;base64,/9j/4AAQSkZJRg==' })).status).toBe(400);
    expect((await post('/api/diary').send({ note: 'x'.repeat(3_200_000) })).status).toBe(413);
    expect((await post('/api/diary').set('Content-Type', 'application/json').send('{oops')).status).toBe(400);
  });
  it('does not cache personal API responses', async () => {
    const response = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
  });
});

describe('Limits on how much one person or address can do', () => {
  const { hashToken } = jest.requireActual('../src/services/sessionService') as typeof import('../src/services/sessionService');
  const spend = (key: string, attempts: number, window = "5 minutes") => pool.query(
    `INSERT INTO auth_attempts(key, attempts, expires_at) VALUES ($1, $2, CURRENT_TIMESTAMP + $3::interval)
     ON CONFLICT (key) DO UPDATE SET attempts = EXCLUDED.attempts, expires_at = EXCLUDED.expires_at`, [hashToken(key), attempts, window]);
  beforeEach(() => pool.query('DELETE FROM auth_attempts'));

  it('counts inside a window, starts again when it ends, and keeps no address or session in the table', async () => {
    const { countAgainst } = await import('../src/services/rateLimit');
    expect([await countAgainst('test:someone', 60), await countAgainst('test:someone', 60), await countAgainst('test:other', 60)]).toEqual([1, 2, 1]);
    await pool.query("UPDATE auth_attempts SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'");
    expect(await countAgainst('test:someone', 60)).toBe(1);
    const rows = (await pool.query('SELECT key, expires_at > CURRENT_TIMESTAMP AS open FROM auth_attempts ORDER BY key')).rows;
    expect(rows.every(row => /^[a-f0-9]{64}$/.test(row.key))).toBe(true);
    expect(rows.filter(row => row.open)).toHaveLength(1);
  });

  it('stops sign-in attempts against one account after twenty, whatever address they come from, without saying whether it exists', async () => {
    const tryLogin = (identifier: string) => request(app).post('/api/auth/login').set('X-Moodie-Request', '1').send({ identifier, password: 'not-the-password' });
    await spend('account:security', 20, '15 minutes');
    const blocked = await tryLogin('security');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBe('900');
    await spend('account:nobody_by_this_name', 20, '15 minutes');
    expect((await tryLogin('nobody_by_this_name')).status).toBe(429);
    expect((await tryLogin('someone_else')).status).toBe(401);
  });

  it('stops a session that makes hundreds of changes in a few minutes, and leaves reading alone', async () => {
    await spend(`writes:${cookie.split('=')[1]}`, 300);
    const blocked = await post('/api/discovery/activity/seen');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBe('300');
    expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(200);
    await pool.query('DELETE FROM auth_attempts');
    expect((await post('/api/discovery/activity/seen')).status).toBe(200);
  });

  it('stops one person following at a rate nobody does by hand', async () => {
    const me = Number((await pool.query("SELECT id FROM users WHERE username = 'security'")).rows[0].id);
    const other = Number((await pool.query("INSERT INTO users (email, username, password_hash) VALUES ('followed@example.test','followed','unused') RETURNING id")).rows[0].id);
    await spend(`follows:${me}`, 60, '10 minutes');
    expect((await post(`/api/discovery/people/${other}/follow`)).status).toBe(429);
    await pool.query('DELETE FROM auth_attempts');
    expect((await post(`/api/discovery/people/${other}/follow`)).status).toBe(201);
  });

  it('sends data that cannot be framed, run or loaded from another site', async () => {
    const response = await request(app).get('/api/health');
    expect(response.headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(response.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});

describe('The shape of the database', () => {
  it('has an index behind every column that points at a response, a recommendation or a person', async () => {
    // Deleting an account or a response has to find everything that points at it. Without an index that is a read
    // of the whole table. Columns that point at films are exempt: films are never deleted.
    const unindexed = await pool.query(`SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND array_length(c.conkey, 1) = 1
        AND c.confrelid::regclass::text IN ('users', 'diary_entries', 'film_suggestions')
        AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND (i.indkey::int2[])[0] = c.conkey[1])
      ORDER BY 1, 2`);
    const legacy = new Set(['emotions', 'recommendations', 'user_movies', 'user_emotion_mappings', 'user_emotion_profiles']);
    expect(unindexed.rows.filter(row => !legacy.has(row.tbl)).map(row => `${row.tbl}.${row.col}`)).toEqual([]);
  });
  it('cannot hold two accounts whose names differ only in case', async () => {
    await pool.query("INSERT INTO users (email, username, password_hash) VALUES ('case@example.test','casename','unused')");
    await expect(pool.query("INSERT INTO users (email, username, password_hash) VALUES ('other@example.test','CaseName','unused')")).rejects.toThrow();
    await expect(pool.query("INSERT INTO users (email, username, password_hash) VALUES ('CASE@example.test','another','unused')")).rejects.toThrow();
  });
  it('sends the web app\'s pages a policy for what they may load, the same one the hosted build sends, and a stricter one with data', async () => {
    const { webContentPolicy, webPermissions } = await import('../src/config/webPolicy');
    // That a served page carries it is checked against a real production server, by the production smoke test.
    expect(webContentPolicy).toContain("script-src 'self'");
    expect(webContentPolicy).not.toMatch(/script-src[^;]*unsafe/);
    const data = await request(app).get('/api/health');
    expect(data.headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
    const hosted = JSON.parse(readFileSync(path.resolve(__dirname, '../../vercel.json'), 'utf8')).headers as { source: string; headers: { key: string; value: string }[] }[];
    const pages = hosted.find(rule => rule.headers.some(header => header.key === 'Content-Security-Policy'))!;
    expect(pages.source).toBe('/((?!api/).*)');
    expect(Object.fromEntries(pages.headers.map(header => [header.key, header.value]))).toMatchObject({ 'Content-Security-Policy': webContentPolicy, 'Permissions-Policy': webPermissions, 'X-Frame-Options': 'DENY' });
  });
  it('works in UTC, in the server and in the database', async () => {
    expect(process.env.TZ).toBe('UTC');
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(0);
    // Whatever the zone is called, it is no hours from UTC, in winter and in summer.
    const offsets = (await pool.query("SELECT EXTRACT(TIMEZONE FROM TIMESTAMPTZ '2026-01-15 12:00+00')::int AS winter, EXTRACT(TIMEZONE FROM TIMESTAMPTZ '2026-07-15 12:00+00')::int AS summer")).rows[0];
    expect(offsets).toEqual({ winter: 0, summer: 0 });
  });
});
