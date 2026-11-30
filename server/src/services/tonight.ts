/**
 * Tonight: a few films to choose one from.
 *
 * Everything else in Moodie fills a list: recommendations from friends, films found through people,
 * films saved for later. An evening needs one film, not a list. This deals a handful from those
 * places, each with the person it came through and their words, and keeps the one that was chosen.
 * The hand changes from day to day and stays the same within a day, so "what was that second one"
 * still has an answer an hour later.
 */
import pool from '../config/database';
import { filmsFor } from '../discovery/service';
import { notify, retract, whySentence } from '../notifications/center';
import { DailyError, isToday } from './daily';
import { ensureMovie } from './movieCacheService';
import { loadSuggestions } from './suggestionService';

export type Source = 'friend' | 'found' | 'people' | 'saved';
interface Film { id: number; title: string; release_date: string | null; poster_path: string | null; backdrop_path: string | null; runtime: number | null; overview: string }
export interface Candidate {
  film: Film; source: Source;
  /** Who it comes through. Nobody, for a film the person saved on their own. */
  person: { id: number; username: string } | null;
  /** That person's own words: why they recommended it, or what they wrote after watching. */
  words: string;
  /** Why it reaches this person through them, for a film the engine found. */
  why: string;
  suggestion_id: number | null;
  /** The person asked to be reminded of it, and the time has come. */
  due: boolean;
}

export const HAND = 5;
// A small stable hash: the order within a source turns over each day without a stored schedule.
const turn = (seed: string) => { let h = 2166136261; for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const date = (value: unknown) => value == null ? null : value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);

async function filmsById(ids: number[]) {
  if (!ids.length) return new Map<number, Film>();
  const rows = (await pool.query(`SELECT id, title, release_date::text, poster_path, backdrop_path, runtime, COALESCE(overview, '') AS overview
    FROM movies WHERE id = ANY($1::int[])`, [ids])).rows;
  return new Map<number, Film>(rows.map(row => [Number(row.id), { ...row, id: Number(row.id), release_date: date(row.release_date), runtime: row.runtime == null ? null : Number(row.runtime) }]));
}

/** The films to choose from: what friends sent first, then films through people, then what was saved. */
export async function candidatesFor(viewerId: number, day: string, limit = HAND, within?: number): Promise<Candidate[]> {
  const [received, engine, saved, seen] = await Promise.all([
    loadSuggestions(viewerId, { box: 'received', limit: 40 }),
    filmsFor(viewerId, 8, 0),
    pool.query(`SELECT sf.movie_id FROM saved_films sf WHERE sf.user_id = $1 ORDER BY sf.created_at DESC LIMIT 40`, [viewerId]),
    pool.query('SELECT DISTINCT movie_id FROM diary_entries WHERE user_id = $1', [viewerId]),
  ]);
  const watched = new Set(seen.rows.map(row => Number(row.movie_id)));
  const pools: Record<Source, Omit<Candidate, 'film'>[]> = { friend: [], found: [], people: [], saved: [] };
  const filmOf = new Map<Omit<Candidate, 'film'>, number>();
  const add = (source: Source, movieId: number, rest: Omit<Candidate, 'film' | 'source'>) => { const item = { source, ...rest }; filmOf.set(item, movieId); pools[source].push(item); };
  for (const row of received) {
    if (row.status !== 'suggested' && row.status !== 'saved') continue;
    add(row.origin === 'sent' ? 'friend' : 'found', Number(row.movie_id), {
      person: { id: Number(row.sender_id), username: row.sender_username },
      words: row.reason || row.source_note || '', why: '', suggestion_id: Number(row.id),
      due: Boolean(row.remind_at && new Date(row.remind_at).getTime() <= Date.now()) });
  }
  for (const pick of engine.films) {
    const lead = pick.paths[0];
    if (!lead) continue;
    const reason = lead.reason as Record<string, any>;
    const why = reason.kind === 'landed' ? { kind: 'landed', film: reason.film.title, enjoyment: reason.enjoyment }
      : reason.kind === 'shared' ? { kind: 'shared', film: reason.film.title, feelings: reason.feelings }
      : reason.kind === 'friend' ? { kind: 'friend', through: reason.through.map((person: { username: string }) => person.username) } : undefined;
    add('people', pick.film.id, { person: lead.person, words: lead.response.note, why: whySentence(why, lead.person.username), suggestion_id: null, due: false });
  }
  for (const row of saved.rows) add('saved', Number(row.movie_id), { person: null, words: '', why: '', suggestion_id: null, due: false });

  // "How long have you got?": a film known to run longer than that is left out. One whose length is not known stays.
  const lengths = within ? await filmsById([...new Set([...filmOf.values()])]) : null;
  const fits = (movieId: number) => { const runtime = lengths?.get(movieId)?.runtime; return !within || runtime == null || runtime <= within; };
  // Within a source, a reminder that is due leads; the rest turn over with the day.
  for (const source of Object.keys(pools) as Source[]) {
    pools[source] = pools[source].filter(item => !watched.has(filmOf.get(item)!) && fits(filmOf.get(item)!))
      .map(item => ({ item, at: turn(`${viewerId}:${day}:${filmOf.get(item)}`) }))
      .sort((a, b) => Number(b.item.due) - Number(a.item.due) || a.at - b.at).map(entry => entry.item);
  }
  // One from each source in turn, so the hand is never five of the same kind while another kind is waiting.
  const order: Source[] = ['friend', 'people', 'found', 'saved'], hand: Omit<Candidate, 'film'>[] = [], taken = new Set<number>();
  while (hand.length < limit && order.some(source => pools[source].length)) {
    for (const source of order) {
      let next = pools[source].shift();
      while (next && taken.has(filmOf.get(next)!)) next = pools[source].shift();
      if (!next || hand.length >= limit) continue;
      taken.add(filmOf.get(next)!); hand.push(next);
    }
  }
  hand.sort((a, b) => Number(b.due) - Number(a.due));
  const films = await filmsById(hand.map(item => filmOf.get(item)!));
  return hand.flatMap(item => { const film = films.get(filmOf.get(item)!); return film ? [{ film, ...item }] : []; });
}

interface PickRow { day: string; movie_id: number; suggestion_id: number | null; told: boolean; created_at: string; sender_id: number | null; sender: string | null; origin: string | null; reason: string | null; logged: boolean }
const pickQuery = `SELECT t.day::text, t.movie_id, t.suggestion_id, t.told, t.created_at, s.sender_id, sender.username AS sender, s.origin, s.reason,
    EXISTS(SELECT 1 FROM diary_entries de WHERE de.user_id = t.user_id AND de.movie_id = t.movie_id) AS logged
  FROM tonight_picks t
  LEFT JOIN film_suggestions s ON s.id = t.suggestion_id AND s.recipient_id = t.user_id
  LEFT JOIN users sender ON sender.id = s.sender_id`;
async function shape(rows: PickRow[]) {
  const films = await filmsById(rows.map(row => Number(row.movie_id)));
  return rows.flatMap(row => {
    const film = films.get(Number(row.movie_id));
    return film ? [{ day: row.day, film, suggestion_id: row.suggestion_id == null ? null : Number(row.suggestion_id),
      person: row.sender_id == null ? null : { id: Number(row.sender_id), username: row.sender! },
      // Only a film a friend sent has someone to tell. One found on their page was never sent.
      can_tell: row.origin === 'sent', told: row.told, words: row.reason ?? '', logged: row.logged, picked_at: row.created_at }] : [];
  });
}

/** Today's choice, and the most recent earlier one that has not been written about yet. */
export async function picksFor(viewerId: number, day: string) {
  const rows = (await pool.query<PickRow>(`${pickQuery} WHERE t.user_id = $1 AND t.day <= $2::date AND t.day >= ($2::date - 7) ORDER BY t.day DESC LIMIT 4`, [viewerId, day])).rows;
  const shaped = await shape(rows);
  const pick = shaped.find(row => row.day === day) ?? null;
  const last = shaped.find(row => row.day < day && !row.logged) ?? null;
  return { pick, last };
}

export async function tonightFor(viewerId: number, day: string, within?: number) {
  const [{ pick, last }, films] = await Promise.all([picksFor(viewerId, day), candidatesFor(viewerId, day, HAND, within)]);
  return { day, pick, last, within: within ?? null, films: films.filter(item => item.film.id !== pick?.film.id) };
}

const tellKey = (suggestionId: number, day: string) => `tonight:${suggestionId}:${day}`;
async function untell(viewerId: number, day: string) {
  const old = (await pool.query(`SELECT t.suggestion_id, s.sender_id FROM tonight_picks t JOIN film_suggestions s ON s.id = t.suggestion_id
    WHERE t.user_id = $1 AND t.day = $2::date AND t.told`, [viewerId, day])).rows[0];
  if (old) await retract(pool, Number(old.sender_id), tellKey(Number(old.suggestion_id), day));
}

/** Choose tonight's film. `tell` lets whoever sent it know, and is the only way they find out. */
export async function choose(viewerId: number, day: string, movieId: number, suggestionId?: number | null, tell = false) {
  if (!isToday(day)) throw new DailyError(409, 'That day is over.');
  await ensureMovie(movieId).catch(() => { throw new DailyError(404, 'Film not found'); });
  const from = suggestionId ? (await pool.query(`SELECT id, sender_id, origin FROM film_suggestions WHERE id = $1 AND recipient_id = $2 AND movie_id = $3`, [suggestionId, viewerId, movieId])).rows[0] : null;
  if (suggestionId && !from) throw new DailyError(404, 'Recommendation not found');
  const told = Boolean(tell && from?.origin === 'sent');
  await untell(viewerId, day);
  await pool.query(`INSERT INTO tonight_picks(user_id, day, movie_id, suggestion_id, told) VALUES ($1, $2::date, $3, $4, $5)
    ON CONFLICT (user_id, day) DO UPDATE SET movie_id = EXCLUDED.movie_id, suggestion_id = EXCLUDED.suggestion_id, told = EXCLUDED.told, created_at = CURRENT_TIMESTAMP`,
  [viewerId, day, movieId, from ? Number(from.id) : null, told]);
  if (told) await notify(pool, { userId: Number(from.sender_id), kind: 'tonight', actorId: viewerId, suggestionId: Number(from.id), movieId, key: tellKey(Number(from.id), day), again: 'keep' });
  return tonightFor(viewerId, day);
}

/** Take the choice back. Any day of the last week can be cleared: "I did not watch it after all". */
export async function unchoose(viewerId: number, day: string) {
  await untell(viewerId, day);
  await pool.query('DELETE FROM tonight_picks WHERE user_id = $1 AND day = $2::date', [viewerId, day]);
}
