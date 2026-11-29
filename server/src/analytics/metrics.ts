/**
 * Totals for a day, counted from what Moodie already holds: accounts, the days people used it,
 * what they made, and what became of each notification. Written to `metrics_daily`, which holds
 * no row about a person. A day can be counted again at any time; the newer numbers replace the older.
 *
 * Days are UTC. Retention is "classic": the share of the people who joined N days before who used
 * Moodie on this exact day. People who objected to being measured are in no cohort.
 */
import pool from '../config/database';
import { stageOf } from '../notifications/policy';
import { inHoldout, holdoutPercent } from '../notifications/holdout';

type Total = [metric: string, dimension: string, value: number];
const DAY = 86_400_000;
export const dayString = (date: Date) => date.toISOString().slice(0, 10);
export const daysBefore = (day: string, n: number) => dayString(new Date(new Date(`${day}T00:00:00Z`).getTime() - n * DAY));
const on = (column: string) => `${column} >= $1::date AND ${column} < $1::date + 1`;

export async function computeDay(day: string, now = new Date()): Promise<Total[]> {
  const totals: Total[] = [];
  const one = async (metric: string, sql: string, params: unknown[] = [day]) => {
    const value = Number((await pool.query(sql, params as any[])).rows[0]?.n ?? 0);
    totals.push([metric, '', value]);
    return value;
  };
  const each = async (metric: string, sql: string, params: unknown[] = [day]) => {
    for (const row of (await pool.query(sql, params as any[])).rows) totals.push([metric, String(row.d ?? ''), Number(row.n)]);
  };

  // Accounts, and what people chose about being measured.
  await one('accounts.total', 'SELECT COUNT(*)::int AS n FROM users WHERE created_at < $1::date + 1');
  await one('accounts.new', `SELECT COUNT(*)::int AS n FROM users WHERE ${on('created_at')}`);

  // Use. Stickiness is the share of the month's people who came on this day.
  const daily = await one('active.day', 'SELECT COUNT(DISTINCT user_id)::int AS n FROM active_days WHERE day = $1::date');
  await each('active.day.platform', 'SELECT platform AS d, COUNT(*)::int AS n FROM active_days WHERE day = $1::date GROUP BY platform');
  await one('active.week', 'SELECT COUNT(DISTINCT user_id)::int AS n FROM active_days WHERE day > $1::date - 7 AND day <= $1::date');
  const monthly = await one('active.month', 'SELECT COUNT(DISTINCT user_id)::int AS n FROM active_days WHERE day > $1::date - 30 AND day <= $1::date');
  if (monthly) totals.push(['active.stickiness', '', daily / monthly]);
  // Of the people here this month, how many came on five or more of its days.
  if (monthly) totals.push(['active.five_days', '', Number((await pool.query(`SELECT COUNT(*)::int AS n FROM (SELECT user_id FROM active_days
    WHERE day > $1::date - 30 AND day <= $1::date GROUP BY user_id HAVING COUNT(DISTINCT day) >= 5) regulars`, [day])).rows[0].n) / monthly]);

  // Retention and first steps, by the day people joined.
  for (const n of [1, 7, 30]) {
    const cohort = (await pool.query(`SELECT COUNT(*)::int AS joined, COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM active_days a WHERE a.user_id = u.id AND a.day = $1::date))::int AS back
      FROM users u WHERE u.created_at >= $1::date - $2::int AND u.created_at < $1::date - $2::int + 1 AND u.usage_analytics <> 'off'`, [day, n])).rows[0];
    if (!cohort.joined) continue;
    totals.push([`retention.d${n}.cohort`, '', Number(cohort.joined)], [`retention.d${n}`, '', Number(cohort.back) / Number(cohort.joined)]);
  }
  const first = (await pool.query(`SELECT COUNT(*)::int AS joined,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM diary_entries de WHERE de.user_id = u.id AND de.created_at < u.created_at + INTERVAL '24 hours'))::int AS responded,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.created_at < u.created_at + INTERVAL '24 hours'))::int AS followed
    FROM users u WHERE u.created_at >= $1::date - 1 AND u.created_at < $1::date`, [day])).rows[0];
  if (first.joined) totals.push(['first_day.cohort', '', Number(first.joined)], ['first_day.responded', '', Number(first.responded) / Number(first.joined)], ['first_day.followed', '', Number(first.followed) / Number(first.joined)]);

  // What people made.
  await each('responses.created', `SELECT visibility AS d, COUNT(*)::int AS n FROM diary_entries WHERE ${on('created_at')} GROUP BY visibility`);
  await one('recommendations.sent', `SELECT COUNT(*)::int AS n FROM film_suggestions WHERE origin = 'sent' AND ${on('created_at')}`);
  await one('recommendations.replied', `SELECT COUNT(*)::int AS n FROM suggestion_replies WHERE ${on('created_at')}`);
  await one('messages.sent', `SELECT COUNT(*)::int AS n FROM suggestion_messages WHERE ${on('created_at')}`);
  await one('follows.made', `SELECT COUNT(*)::int AS n FROM follows WHERE ${on('created_at')}`);
  await one('likes.given', `SELECT COUNT(*)::int AS n FROM entry_reactions WHERE ${on('created_at')}`);
  await one('comments.written', `SELECT COUNT(*)::int AS n FROM entry_comments WHERE ${on('created_at')}`);
  await one('films.saved', `SELECT COUNT(*)::int AS n FROM saved_films WHERE ${on('created_at')}`);
  await one('films.set_aside', `SELECT COUNT(*)::int AS n FROM discovery_hidden WHERE ${on('created_at')}`);
  await one('daily.answers', 'SELECT COUNT(*)::int AS n FROM daily_answers WHERE day = $1::date');

  // Notifications: recorded on this day, and what became of the ones sent to a phone on it.
  await each('notifications.recorded', `SELECT kind AS d, COUNT(*)::int AS n FROM notifications WHERE ${on('created_at')} GROUP BY kind`);
  await each('notifications.sent', `SELECT kind AS d, COUNT(*)::int AS n FROM notifications WHERE push_state = 'sent' AND ${on('push_sent_at')} GROUP BY kind`);
  await each('notifications.opened', `SELECT kind AS d, COUNT(*)::int AS n FROM notifications WHERE push_state = 'sent' AND ${on('push_sent_at')} AND opened_at IS NOT NULL GROUP BY kind`);
  await each('notifications.read', `SELECT kind AS d, COUNT(*)::int AS n FROM notifications WHERE push_state = 'sent' AND ${on('push_sent_at')} AND read_at IS NOT NULL GROUP BY kind`);
  await each('notifications.not_sent', `SELECT COALESCE(push_reason, 'unknown') AS d, COUNT(*)::int AS n FROM notifications WHERE push_state = 'skipped' AND ${on('created_at')} GROUP BY push_reason`);
  await each('notifications.switched_off', `SELECT category AS d, COUNT(*)::int AS n FROM notification_preferences WHERE NOT push AND ${on('updated_at')} GROUP BY category`);

  await each('events', `SELECT name AS d, COUNT(*)::int AS n FROM usage_events WHERE ${on('occurred_at')} GROUP BY name`);

  // A picture of now, so only worth taking for today or yesterday.
  if (day >= daysBefore(dayString(now), 1)) {
    await each('measuring.choice', 'SELECT usage_analytics AS d, COUNT(*)::int AS n FROM users GROUP BY usage_analytics', []);
    await one('phones.reachable', 'SELECT COUNT(*)::int AS n FROM users u WHERE u.push_notifications AND EXISTS (SELECT 1 FROM push_devices pd WHERE pd.user_id = u.id)', []);
    const people = (await pool.query(`SELECT u.id, u.created_at, u.last_active_at,
        (SELECT COUNT(DISTINCT de.movie_id)::int FROM diary_entries de WHERE de.user_id = u.id) AS diary,
        (SELECT COUNT(*)::int FROM follows f WHERE f.follower_id = u.id) AS following,
        EXISTS (SELECT 1 FROM active_days a WHERE a.user_id = u.id AND a.day = $1::date) AS here
      FROM users u`, [day])).rows;
    const stages: Record<string, number> = {}, groups = { held: [0, 0], told: [0, 0] };
    for (const person of people) {
      const stage = stageOf({ now: now.getTime(), joined: new Date(person.created_at).getTime(), lastActive: person.last_active_at ? new Date(person.last_active_at).getTime() : null, diary: Number(person.diary), following: Number(person.following) });
      stages[stage] = (stages[stage] ?? 0) + 1;
      const group = inHoldout(Number(person.id)) ? groups.held : groups.told;
      group[0] += 1; if (person.here) group[1] += 1;
    }
    for (const [stage, count] of Object.entries(stages)) totals.push(['people.stage', stage, count]);
    // With a share of people held back from what Moodie plans, the difference between these two is what planning is worth.
    if (holdoutPercent() > 0) for (const [name, [size, here]] of Object.entries(groups)) if (size) totals.push(['holdout.active', name, here / size], ['holdout.size', name, size]);
  }
  return totals;
}

/** Count the last `days` days ending yesterday (and today so far), and store them. */
export async function computeRecent(days = 3, now = new Date()) {
  const today = dayString(now);
  let rows = 0;
  for (let back = days; back >= 0; back--) {
    const day = daysBefore(today, back), totals = await computeDay(day, now);
    await pool.transaction(async client => {
      await client.query('DELETE FROM metrics_daily WHERE day = $1::date', [day]);
      for (const [metric, dimension, value] of totals) {
        await client.query('INSERT INTO metrics_daily(day, metric, dimension, value) VALUES ($1::date, $2, $3, $4)', [day, metric, dimension, value]);
      }
    });
    rows += totals.length;
  }
  return rows;
}

/** The stored totals for a stretch of days, as { day: { 'metric' or 'metric:dimension': value } }. */
export async function totalsFor(days = 14, now = new Date()) {
  const result = await pool.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, metric, dimension, value FROM metrics_daily WHERE day > $1::date - $2::int ORDER BY day, metric, dimension`, [dayString(now), days]);
  const byDay: Record<string, Record<string, number>> = {};
  for (const row of result.rows) (byDay[row.day] ??= {})[row.dimension ? `${row.metric}:${row.dimension}` : row.metric] = Number(row.value);
  return byDay;
}
