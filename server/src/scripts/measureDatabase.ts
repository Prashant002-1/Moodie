/**
 * npm --workspace server run db:measure [-- --people=5000] [-- --keep]
 * Fills a disposable PostgreSQL database with a made-up community, then times the requests the
 * apps make most, through the real app, and prints the slowest statement plans it can explain.
 *
 * It refuses to run anywhere but a local database whose name starts with moodie_test_.
 * The numbers say where time goes as the tables grow; they say nothing about a real deployment.
 */
import { performance } from 'perf_hooks';
import request from 'supertest';

const urlText = process.env.MOODIE_TEST_DATABASE_URL ?? '';
const target = urlText ? new URL(urlText) : null;
if (!target || !/^\/moodie_test_[a-z0-9_]+$/.test(target.pathname) || !['127.0.0.1', 'localhost'].includes(target.hostname)) {
  console.error('Set MOODIE_TEST_DATABASE_URL to a local database named moodie_test_… before measuring.');
  process.exit(1);
}
process.env.NODE_ENV = 'test';
process.env.DATABASE_DRIVER = 'postgres';
process.env.DATABASE_URL = urlText;
process.env.DATABASE_SSL_MODE = 'disable';

const flag = (name: string, fallback: number) => Number(process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1]) || fallback;
const PEOPLE = flag('people', 5000), FILMS = flag('films', 2000), PER_PERSON = flag('responses', 30), FOLLOWS = flag('follows', 20), ROUNDS = flag('rounds', 15);

void (async () => {
  const { default: pool, migrateDatabase } = await import('../config/database');
  const { default: app } = await import('../app');
  try {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrateDatabase();
    const started = performance.now();
    await pool.query('SELECT setseed(0.42)');
    await pool.query(`INSERT INTO movies(id, title, release_date, poster_path, tmdb_data) SELECT g, 'Film ' || g, DATE '1960-01-01' + (g * 11 % 23000), '/p' || g || '.jpg', '{}' FROM generate_series(1, $1) g`, [FILMS]);
    await pool.query(`INSERT INTO users(email, username, password_hash, created_at, last_active_at, timezone)
      SELECT 'person' || g || '@example.test', 'person_' || g, 'unused', CURRENT_TIMESTAMP - (random() * 400 || ' days')::interval, CURRENT_TIMESTAMP - (random() * 30 || ' days')::interval, 'UTC' FROM generate_series(1, $1) g`, [PEOPLE]);
    // A few films are written about far more than the rest, as in life.
    await pool.query(`INSERT INTO diary_entries(user_id, movie_id, note, visibility, enjoyment, happy, sad, surprised, watched_on, created_at)
      SELECT u, 1 + floor(power(random(), 2.5) * $2)::int, CASE WHEN random() < 0.6 THEN 'A few words about how it felt, written for ' || u ELSE '' END,
        CASE WHEN random() < 0.7 THEN 'public' ELSE 'private' END, (ARRAY['loved','liked','mixed','not_for_me',NULL])[1 + floor(random() * 5)::int],
        random(), random() * 0.5, random() * 0.3, CURRENT_DATE - (random() * 700)::int, CURRENT_TIMESTAMP - (random() * 700 || ' days')::interval
      FROM generate_series(1, $1) u, generate_series(1, $3) n`, [PEOPLE, FILMS, PER_PERSON]);
    await pool.query(`INSERT INTO follows(follower_id, followed_id, created_at) SELECT u, other, CURRENT_TIMESTAMP - (random() * 300 || ' days')::interval
      FROM (SELECT u, 1 + floor(random() * $1)::int AS other FROM generate_series(1, $1) u, generate_series(1, $2) n) pairs WHERE u <> other ON CONFLICT DO NOTHING`, [PEOPLE, FOLLOWS]);
    await pool.query(`INSERT INTO entry_reactions(user_id, entry_id) SELECT 1 + floor(random() * $1)::int, de.id FROM diary_entries de, generate_series(1, 3) n WHERE de.visibility = 'public' AND random() < 0.5 ON CONFLICT DO NOTHING`, [PEOPLE]);
    await pool.query(`INSERT INTO entry_comments(user_id, entry_id, body) SELECT 1 + floor(random() * $1)::int, de.id, 'I felt that too.' FROM diary_entries de WHERE de.visibility = 'public' AND random() < 0.2`, [PEOPLE]);
    await pool.query(`INSERT INTO saved_films(user_id, movie_id) SELECT DISTINCT u, 1 + floor(random() * $2)::int FROM generate_series(1, $1) u, generate_series(1, 8) n ON CONFLICT DO NOTHING`, [PEOPLE, FILMS]);
    await pool.query(`INSERT INTO film_suggestions(sender_id, recipient_id, movie_id, origin, reason, created_at)
      SELECT f.followed_id, f.follower_id, 1 + floor(random() * $1)::int, 'sent', 'You would like this one.', CURRENT_TIMESTAMP - (random() * 200 || ' days')::interval FROM follows f WHERE random() < 0.3`, [FILMS]);
    await pool.query(`INSERT INTO notifications(user_id, kind, category, actor_id, suggestion_id, movie_id, dedupe_key, created_at, updated_at, read_at, push_state)
      SELECT s.recipient_id, 'recommendation', 'direct', s.sender_id, s.id, s.movie_id, 'recommendation:' || s.id, s.created_at, s.created_at, CASE WHEN random() < 0.8 THEN s.created_at END, 'skipped' FROM film_suggestions s`);
    await pool.query(`INSERT INTO notifications(user_id, kind, category, actor_id, entry_id, movie_id, dedupe_key, count, push_state)
      SELECT de.user_id, 'like', 'reactions', MAX(er.user_id), de.id, de.movie_id, 'like:' || de.id, COUNT(*), 'skipped' FROM entry_reactions er JOIN diary_entries de ON de.id = er.entry_id WHERE er.user_id <> de.user_id GROUP BY de.id`);
    await pool.query(`INSERT INTO daily_answers(user_id, day, question_id, movie_id) SELECT u, CURRENT_DATE - d, 'q' || d, 1 + floor(random() * $2)::int FROM generate_series(1, $1) u, generate_series(0, 6) d WHERE random() < 0.3`, [PEOPLE, FILMS]);
    await pool.query(`INSERT INTO active_days(user_id, day, platform) SELECT u, CURRENT_DATE - d, 'ios' FROM generate_series(1, $1) u, generate_series(0, 60) d WHERE random() < 0.35`, [PEOPLE]);
    await pool.query(`INSERT INTO push_devices(token, user_id, environment) SELECT md5(u::text) || md5((u + 1)::text), u, 'sandbox' FROM generate_series(1, $1) u WHERE u % 4 = 0`, [PEOPLE]);
    await pool.query('ANALYZE');
    const sizes = (await pool.query(`SELECT relname, n_live_tup::int AS rows FROM pg_stat_user_tables WHERE n_live_tup > 0 ORDER BY n_live_tup DESC LIMIT 12`)).rows;
    console.log(`Filled in ${((performance.now() - started) / 1000).toFixed(1)}s: ${sizes.map(row => `${row.relname} ${row.rows}`).join(', ')}`);

    // One ordinary person: signs in through the real route, so every request below is a real one.
    const password = 'measure-database-password';
    const made = await request(app).post('/api/auth/register').set('X-Moodie-Request', '1').send({ username: 'measured', email: 'measured@example.test', password, acceptTerms: true, confirmAge: true });
    const cookie = made.headers['set-cookie'][0].split(';')[0], me = Number(made.body.user.id);
    await pool.query(`UPDATE diary_entries SET user_id = $1 WHERE id IN (SELECT id FROM diary_entries WHERE user_id = 7 LIMIT 60)`, [me]);
    await pool.query(`INSERT INTO follows(follower_id, followed_id) SELECT $1, g FROM generate_series(10, 49) g ON CONFLICT DO NOTHING`, [me]);
    await pool.query(`INSERT INTO follows(follower_id, followed_id) SELECT g, $1 FROM generate_series(30, 89) g ON CONFLICT DO NOTHING`, [me]);
    await pool.query(`INSERT INTO film_suggestions(sender_id, recipient_id, movie_id, origin, reason) SELECT g, $1, g, 'sent', 'For you.' FROM generate_series(10, 21) g`, [me]);
    await pool.query(`INSERT INTO notifications(user_id, kind, category, actor_id, suggestion_id, movie_id, dedupe_key) SELECT s.recipient_id, 'recommendation', 'direct', s.sender_id, s.id, s.movie_id, 'recommendation:' || s.id FROM film_suggestions s WHERE s.recipient_id = $1`, [me]);
    const someone = 'person_12', entry = Number((await pool.query(`SELECT id FROM diary_entries WHERE visibility = 'public' AND user_id = 12 LIMIT 1`)).rows[0].id);
    const film = Number((await pool.query(`SELECT movie_id FROM diary_entries WHERE user_id = $1 LIMIT 1`, [me])).rows[0].movie_id);
    await pool.query('ANALYZE');

    const day = new Date().toISOString().slice(0, 10);
    const gets = ['/auth/me', `/today?day=${day}`, '/discovery/feed', '/discovery/feed?scope=following', '/discovery/feed?kind=written', '/discovery/for-you?limit=12', '/discovery/introductions',
      '/discovery/activity?limit=40&includeResponses=true&includeSuggestions=true', '/notifications', '/suggestions', '/suggestions/summary', '/diary?limit=20', '/diary/summary', '/library/saved',
      `/discovery/people/${someone}`, `/discovery/people/${someone}/tie`, '/discovery/people', `/discovery/films/${film}`, `/discovery/films/${film}/voices`, `/discovery/recipients?movieId=${film}`,
      `/discovery/entries/${entry}`, `/discovery/entries/${entry}/comments`, `/daily?day=${day}`, '/discovery/starter', '/auth/export'];
    const results: { route: string; median: number; worst: number; status: number }[] = [];
    for (const route of gets) {
      const times: number[] = []; let status = 0;
      for (let i = 0; i < ROUNDS; i++) {
        const t = performance.now();
        const response = await request(app).get(`/api${route}`).set('Cookie', cookie);
        times.push(performance.now() - t); status = response.status;
      }
      times.sort((a, b) => a - b);
      results.push({ route, median: times[Math.floor(times.length / 2)], worst: times[times.length - 1], status });
    }
    const writes: [string, () => request.Test][] = [
      ['POST like', () => request(app).post(`/api/discovery/entries/${entry}/like`).set('Cookie', cookie).set('X-Moodie-Request', '1')],
      ['DELETE like', () => request(app).delete(`/api/discovery/entries/${entry}/like`).set('Cookie', cookie).set('X-Moodie-Request', '1')],
      ['POST follow', () => request(app).post('/api/discovery/people/200/follow').set('Cookie', cookie).set('X-Moodie-Request', '1')],
      ['DELETE follow', () => request(app).delete('/api/discovery/people/200/follow').set('Cookie', cookie).set('X-Moodie-Request', '1')],
      ['POST /recommendations (older engine)', () => request(app).post('/api/recommendations').set('Cookie', cookie).set('X-Moodie-Request', '1').send({ signal: { neutral: 0, happy: 0.8, sad: 0.2, angry: 0, fearful: 0, disgusted: 0, surprised: 0 } })],
      ['POST login', () => request(app).post('/api/auth/login').set('X-Moodie-Request', '1').send({ identifier: 'measured', password })],
    ];
    for (const [route, call] of writes) {
      const times: number[] = []; let status = 0;
      for (let i = 0; i < 5; i++) { const t = performance.now(); status = (await call()).status; times.push(performance.now() - t); }
      times.sort((a, b) => a - b);
      results.push({ route, median: times[2], worst: times[4], status });
    }
    const { planAll } = await import('../notifications/planner');
    const { deliverNotifications } = await import('../notifications/push');
    const { computeDay, dayString } = await import('../analytics/metrics');
    const { purgeExpired } = await import('../services/upkeep');
    for (const [name, job] of [['job: plan notifications', () => planAll(new Date(), true)], ['job: deliver', () => deliverNotifications({ send: async () => ({ status: 'sent' as const }) })],
      ['job: totals for a day', () => computeDay(dayString(new Date()))], ['job: purge', () => purgeExpired()]] as [string, () => Promise<unknown>][]) {
      const t = performance.now(); await job(); const took = performance.now() - t;
      results.push({ route: name, median: took, worst: took, status: 200 });
    }
    console.log('\nrequest'.padEnd(78) + 'median ms'.padStart(10) + 'worst ms'.padStart(10) + '  status');
    for (const row of results.sort((a, b) => b.median - a.median)) console.log(row.route.padEnd(77) + row.median.toFixed(1).padStart(10) + row.worst.toFixed(1).padStart(10) + `  ${row.status}`);
    if (process.argv.includes('--json')) console.log(JSON.stringify(results));
  } catch (error) {
    console.error(error); process.exitCode = 1;
  } finally { if (!process.argv.includes('--keep')) await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;').catch(() => undefined); await pool.end().catch(() => undefined); }
})();
