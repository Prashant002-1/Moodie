/**
 * What Moodie tells someone without anyone else having done something to them just now.
 *
 * Everything planned here is made of something real: a film that is waiting, a response from someone they follow,
 * friends who answered the day's question, a film through a person with the reason, a viewing from a year ago.
 * When there is nothing real to say, nothing is sent. There is no "we miss you".
 *
 * What is planned depends on where the person is (see `stageOf`): someone who has just joined is shown where to
 * start; someone using Moodie hears about their circle; someone who has been away is asked back at three, seven,
 * fourteen and thirty days, and after that Moodie stops until they return on their own.
 */
import pool from '../config/database';
import { filmsFor } from '../discovery/service';
import { visiblePerson, visibleResponse } from '../services/communitySafety';
import { memoryFor } from '../services/daily';
import { localDay, localHour, notify } from './center';
import { inHoldout } from './holdout';
import { Category, Kind, Sent, Situation, decide, returnDue, stageOf, targetHour } from './policy';

const DAY = 86_400_000;
interface Person { id: number; timezone: string | null; quiet_start: number; quiet_end: number; last_active_at: string | null; created_at: string; usual_hour: number | null; diary: number; following: number }
interface Candidate { kind: Kind; key: string; actorId?: number; entryId?: number; suggestionId?: number; movieId?: number; count?: number; data?: Record<string, unknown> }

/** What a person has been sent, and whether they engaged with it. Shared by the planner and by delivery. */
export async function situationFor(userId: number, now: Date): Promise<Situation> {
  const user = (await pool.query('SELECT timezone, quiet_start, quiet_end, last_active_at FROM users WHERE id = $1', [userId])).rows[0];
  const off = await pool.query<{ category: Category }>('SELECT category FROM notification_preferences WHERE user_id = $1 AND NOT push', [userId]);
  const sent = await pool.query(`SELECT category, push_sent_at, (opened_at IS NOT NULL OR read_at IS NOT NULL) AS engaged FROM notifications
    WHERE user_id = $1 AND push_state = 'sent' ORDER BY push_sent_at DESC LIMIT 60`, [userId]);
  const history: Sent[] = sent.rows.map(row => ({ category: row.category, at: new Date(row.push_sent_at).getTime(), engaged: Boolean(row.engaged) }));
  return { now: now.getTime(), localHour: localHour(user.timezone, now), quietStart: Number(user.quiet_start), quietEnd: Number(user.quiet_end),
    lastActive: user.last_active_at ? new Date(user.last_active_at).getTime() : null, off: new Set(off.rows.map(row => row.category)), history };
}

// Films sent to the person that they have not watched, newest first.
async function waiting(userId: number): Promise<Candidate | null> {
  const rows = (await pool.query(`SELECT s.id, s.movie_id, u.username FROM film_suggestions s JOIN users u ON u.id = s.sender_id
    WHERE s.recipient_id = $1 AND s.origin = 'sent' AND NOT s.archived AND s.linked_entry_id IS NULL AND ${visiblePerson('$1', 's.sender_id')}
    ORDER BY s.created_at DESC LIMIT 5`, [userId])).rows;
  if (!rows.length) return null;
  return { kind: 'waiting', key: `waiting:${rows.map(row => row.id).join(',')}`, movieId: Number(rows[0].movie_id), count: rows.length, data: { names: [...new Set(rows.map(row => row.username))] } };
}
// A written response from someone they follow. One about a film that is waiting for them, or that they saved, comes first.
async function circleResponse(userId: number, since: Date, onlyRelevant: boolean): Promise<Candidate | null> {
  const row = (await pool.query(`SELECT de.id, de.user_id, de.movie_id,
      (SELECT sender.username FROM film_suggestions s JOIN users sender ON sender.id = s.sender_id
        WHERE s.recipient_id = $1 AND s.movie_id = de.movie_id AND NOT s.archived AND s.linked_entry_id IS NULL LIMIT 1) AS from_name,
      EXISTS(SELECT 1 FROM film_suggestions s WHERE s.recipient_id = $1 AND s.movie_id = de.movie_id AND NOT s.archived AND s.linked_entry_id IS NULL) AS waiting,
      EXISTS(SELECT 1 FROM saved_films sf WHERE sf.user_id = $1 AND sf.movie_id = de.movie_id) AS saved
    FROM diary_entries de JOIN follows f ON f.followed_id = de.user_id AND f.follower_id = $1
    WHERE de.visibility = 'public' AND TRIM(de.note) <> '' AND de.created_at > $2 AND ${visibleResponse('$1')}
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = $1 AND n.entry_id = de.id)
    ORDER BY (EXISTS(SELECT 1 FROM film_suggestions s WHERE s.recipient_id = $1 AND s.movie_id = de.movie_id AND NOT s.archived AND s.linked_entry_id IS NULL)
      OR EXISTS(SELECT 1 FROM saved_films sf WHERE sf.user_id = $1 AND sf.movie_id = de.movie_id)) DESC, de.created_at DESC LIMIT 1`, [userId, since])).rows[0];
  if (!row || (onlyRelevant && !row.waiting && !row.saved)) return null;
  return { kind: 'circle_response', key: `circle:${row.id}`, actorId: Number(row.user_id), entryId: Number(row.id), movieId: Number(row.movie_id),
    data: { waiting: Boolean(row.waiting), saved: Boolean(row.saved), ...(row.from_name ? { from: row.from_name } : {}) } };
}
// People they follow who answered today's question, when they have not.
async function questionAnswers(userId: number, day: string): Promise<Candidate | null> {
  const mine = await pool.query('SELECT 1 FROM daily_answers WHERE user_id = $1 AND day = $2::date', [userId, day]);
  if (mine.rowCount) return null;
  const rows = (await pool.query(`SELECT u.username FROM daily_answers a JOIN follows f ON f.followed_id = a.user_id AND f.follower_id = $1 JOIN users u ON u.id = a.user_id
    WHERE a.day = $2::date AND ${visiblePerson('$1', 'a.user_id')} ORDER BY a.created_at`, [userId, day])).rows;
  if (!rows.length) return null;
  return { kind: 'question_answers', key: `question:${day}`, count: rows.length, data: { day, names: rows.slice(0, 3).map(row => row.username) } };
}
// The first film through people, with why it reaches them through that person.
async function path(userId: number): Promise<Candidate | null> {
  const film = (await filmsFor(userId, 1, 0)).films[0], lead = film?.paths[0];
  if (!film || !lead) return null;
  const reason = lead.reason as Record<string, any>;
  const why = reason.kind === 'landed' ? { kind: 'landed', film: reason.film.title, enjoyment: reason.enjoyment }
    : reason.kind === 'shared' ? { kind: 'shared', film: reason.film.title, feelings: reason.feelings }
    : reason.kind === 'friend' ? { kind: 'friend', through: reason.through.map((person: { username: string }) => person.username) } : undefined;
  return { kind: 'path', key: `path:${film.film.id}`, actorId: lead.person.id, entryId: lead.response.id, movieId: film.film.id, data: why ? { why } : {} };
}
async function memory(userId: number, day: string): Promise<Candidate | null> {
  const found = await memoryFor(userId, day);
  return found ? { kind: 'memory', key: `memory:${found.entry.id}:${day}`, entryId: found.entry.id, movieId: found.entry.movie_id, data: { years: found.years, months: found.months } } : null;
}
async function start(userId: number): Promise<Candidate | null> {
  const films = (await pool.query(`SELECT m.title FROM movies m JOIN diary_entries de ON de.movie_id = m.id AND de.visibility = 'public' AND de.user_id <> $1 AND ${visibleResponse('$1')}
    GROUP BY m.id ORDER BY COUNT(DISTINCT de.user_id) DESC, m.id LIMIT 3`, [userId])).rows;
  return { kind: 'start', key: 'start', data: { titles: films.map(row => row.title) } };
}

/**
 * Decide what, if anything, to tell one person now, and record it. Returns the kind planned, or null.
 * `force` skips the wait for the person's usual hour (used by tests and by a manual run).
 */
export async function planFor(person: Person, now: Date, force = false): Promise<Kind | null> {
  const hour = localHour(person.timezone, now);
  // Without knowing where someone is, Moodie cannot tell day from night, so it plans nothing for them.
  if (hour === null) return null;
  if (!force && hour !== targetHour(person.usual_hour)) return null;
  if (inHoldout(person.id)) return null;
  const situation = await situationFor(person.id, now);
  const lastActive = person.last_active_at ? new Date(person.last_active_at).getTime() : null;
  const joined = new Date(person.created_at).getTime();
  const stage = stageOf({ now: now.getTime(), joined, lastActive, diary: person.diary, following: person.following });
  const idleDays = (now.getTime() - (lastActive ?? joined)) / DAY;
  const day = localDay(person.timezone, now);
  const allowed = (kind: Kind, category: Category) => decide(kind, category, situation).action !== 'skip';
  let pick: { candidate: Candidate; category: Category } | null = null;
  const consider = async (category: Category, ...sources: (() => Promise<Candidate | null>)[]) => {
    for (const read of sources) {
      if (pick) return;
      const candidate = await read();
      if (!candidate || !allowed(candidate.kind, category)) continue;
      // Never the same thing twice, even if it went unanswered.
      const told = await pool.query('SELECT 1 FROM notifications WHERE user_id = $1 AND dedupe_key = $2', [person.id, candidate.key]);
      if (!told.rowCount) pick = { candidate, category };
    }
  };

  if (stage === 'away' || stage === 'gone') {
    const sentSince = Number((await pool.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND category = 'return' AND push_state = 'sent'
      AND push_sent_at > COALESCE($2::timestamp, 'epoch')`, [person.id, person.last_active_at])).rows[0].n);
    if (!returnDue(idleDays, sentSince)) return null;
    // The most concrete reason to come back first. Whatever it is, it counts as asking them back.
    const since = new Date(lastActive ?? joined);
    await consider('return', () => waiting(person.id), () => circleResponse(person.id, since, false), () => questionAnswers(person.id, day), () => path(person.id));
  } else if (stage === 'new') {
    // A day after joining with nothing in the diary: where to start. Said once.
    if (idleDays * 24 >= 20) await consider('return', () => start(person.id));
  } else {
    await consider('circle', () => questionAnswers(person.id, day), () => circleResponse(person.id, new Date(now.getTime() - DAY), true));
    await consider('for_you', () => memory(person.id, day));
    if (idleDays >= 2) {
      const recent = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'path' AND created_at > $2`, [person.id, new Date(now.getTime() - 7 * DAY)]);
      if (!recent.rowCount) await consider('for_you', () => path(person.id));
    }
  }
  if (!pick) return null;
  const { candidate, category } = pick as { candidate: Candidate; category: Category };
  const created = await notify(pool, { userId: person.id, kind: candidate.kind, category, actorId: candidate.actorId, entryId: candidate.entryId, suggestionId: candidate.suggestionId,
    movieId: candidate.movieId, key: candidate.key, data: candidate.data, count: candidate.count });
  return created ? candidate.kind : null;
}

/** Reminders people set for themselves that have come due. Recorded for everyone, whether or not they have a phone registered. */
export async function planReminders() {
  const result = await pool.query(`INSERT INTO notifications(user_id, kind, category, actor_id, suggestion_id, movie_id, dedupe_key)
    SELECT s.recipient_id, 'reminder', 'direct', s.sender_id, s.id, s.movie_id, 'reminder:' || s.id || ':' || to_char(s.remind_at, 'YYYYMMDDHH24MI')
    FROM film_suggestions s WHERE s.remind_at IS NOT NULL AND s.remind_at <= CURRENT_TIMESTAMP AND NOT s.archived AND s.linked_entry_id IS NULL
      AND ${visiblePerson('s.recipient_id', 's.sender_id')}
    ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING id`);
  return result.rows.length;
}

/** One pass over everyone who can be reached on a phone. Run a few times an hour. */
export async function planAll(now = new Date(), force = false) {
  const reminders = await planReminders();
  const people = await pool.query<Person>(`SELECT u.id, u.timezone, u.quiet_start, u.quiet_end, u.last_active_at, u.created_at, u.usual_hour,
      (SELECT COUNT(DISTINCT de.movie_id)::int FROM diary_entries de WHERE de.user_id = u.id) AS diary,
      (SELECT COUNT(*)::int FROM follows f WHERE f.follower_id = u.id) AS following
    FROM users u WHERE u.push_notifications AND u.timezone IS NOT NULL AND EXISTS (SELECT 1 FROM push_devices pd WHERE pd.user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM moderation_actions ma WHERE ma.target_kind = 'person' AND ma.target_id = u.id)
    ORDER BY u.id`);
  const planned: Partial<Record<Kind, number>> = {};
  for (const person of people.rows) {
    try {
      const kind = await planFor({ ...person, id: Number(person.id), diary: Number(person.diary), following: Number(person.following) }, now, force);
      if (kind) planned[kind] = (planned[kind] ?? 0) + 1;
    } catch (error) { console.error(`Planning notifications for person ${person.id} failed:`, (error as Error).message); }
  }
  return { reminders, people: people.rows.length, planned };
}
