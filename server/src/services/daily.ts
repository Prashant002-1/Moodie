/**
 * The daily question: one a day, the same for everyone, answered with one film.
 *
 * People watch a film or two a week, so a diary alone gives no reason to open
 * Moodie every day. A question does, and every answer is a film two people may
 * turn out to share. There are no streaks and no count of days answered.
 */
import { readFileSync } from 'fs';
import path from 'path';
import pool from '../config/database';
import { projectRoot } from '../config/env';
import { visiblePerson } from './communitySafety';
import { ensureMovie } from './movieCacheService';

export interface Question { id: string; prompt: string; lean: 'loved' | 'liked' | 'not_for_me' | null }
const bank = (JSON.parse(readFileSync(path.join(projectRoot, 'database/daily-questions.json'), 'utf8')) as { questions: Question[] }).questions;
const EPOCH = Date.UTC(2026, 0, 1), DAY = 86_400_000;
const dayNumber = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - EPOCH) / DAY);
const utcDay = (offset = 0) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

export class DailyError extends Error { constructor(public status: number, message: string) { super(message); } }

/** The question for a calendar day. Deterministic, so every client and every server agrees without a schedule. */
export function questionFor(day: string): Question {
  const index = ((dayNumber(day) % bank.length) + bank.length) % bank.length;
  return bank[index];
}
/** A person's "today" is their own calendar day, which is within a day of the server's whichever way. */
export const isToday = (day: string) => Math.abs(dayNumber(day) - dayNumber(utcDay())) <= 1;
export const defaultDay = () => utcDay();
export const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - DAY).toISOString().slice(0, 10);

interface AnswerRow { user_id: number; username: string; movie_id: number; title: string; release_date: string | null; poster_path: string | null; created_at: string; following: boolean }

export async function dailyFor(viewerId: number, day: string) {
  if (dayNumber(day) > dayNumber(utcDay()) + 1) throw new DailyError(400, 'That day has not come yet.');
  const question = questionFor(day);
  const result = await pool.query<AnswerRow>(`SELECT a.user_id, u.username, a.movie_id, m.title, m.release_date::text, m.poster_path, a.created_at,
      EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followed_id = a.user_id) AS following
    FROM daily_answers a JOIN users u ON u.id = a.user_id JOIN movies m ON m.id = a.movie_id
    WHERE a.day = $2::date AND (a.user_id = $1 OR ${visiblePerson('$1', 'a.user_id')})
    ORDER BY a.created_at, a.id`, [viewerId, day]);
  const rows = result.rows.map(row => ({ ...row, user_id: Number(row.user_id), movie_id: Number(row.movie_id) }));
  const own = rows.find(row => row.user_id === viewerId) ?? null;
  const open = isToday(day);
  // What others chose is shown once you have chosen, or once the day is over.
  const revealed = Boolean(own) || !open;
  const groups = new Map<number, { film: { id: number; title: string; release_date: string | null; poster_path: string | null }; people: { id: number; username: string; following: boolean }[]; you: boolean }>();
  for (const row of rows) {
    const group = groups.get(row.movie_id) ?? { film: { id: row.movie_id, title: row.title, release_date: row.release_date, poster_path: row.poster_path }, people: [], you: false };
    groups.set(row.movie_id, group);
    if (row.user_id === viewerId) group.you = true; else group.people.push({ id: row.user_id, username: row.username, following: row.following });
  }
  const followed = (group: { people: { following: boolean }[] }) => group.people.filter(person => person.following).length;
  const answers = [...groups.values()]
    .map(group => ({ ...group, people: [...group.people].sort((a, b) => Number(b.following) - Number(a.following) || a.username.localeCompare(b.username)) }))
    // Your own choice first, then the films people you follow chose, then the ones most people chose.
    .sort((a, b) => Number(b.you) - Number(a.you) || followed(b) - followed(a) || b.people.length - a.people.length || a.film.title.localeCompare(b.film.title))
    .slice(0, 40).map(group => ({ ...group, more: Math.max(0, group.people.length - 6), people: group.people.slice(0, 6) }));
  const others = rows.filter(row => row.user_id !== viewerId);
  return {
    day, question: { id: question.id, prompt: question.prompt, lean: question.lean }, open, revealed,
    mine: own ? { film: { id: own.movie_id, title: own.title, release_date: own.release_date, poster_path: own.poster_path }, created_at: own.created_at } : null,
    // Before you answer you can see who has, not what they said.
    answered: { total: others.length, following: others.filter(row => row.following).slice(0, 12).map(row => ({ id: row.user_id, username: row.username })) },
    answers: revealed ? answers : [],
  };
}

export async function answerDaily(viewerId: number, day: string, movieId: number, enjoyment?: 'loved' | 'liked' | 'mixed' | 'not_for_me' | null) {
  if (!isToday(day)) throw new DailyError(409, 'That day is over. Today has its own question.');
  await ensureMovie(movieId).catch(() => { throw new DailyError(404, 'Film not found'); });
  const question = questionFor(day);
  await pool.transaction(async client => {
    await client.query(`INSERT INTO daily_answers(user_id, day, question_id, movie_id) VALUES ($1, $2::date, $3, $4)
      ON CONFLICT (user_id, day) DO UPDATE SET movie_id = EXCLUDED.movie_id, question_id = EXCLUDED.question_id, updated_at = CURRENT_TIMESTAMP`,
    [viewerId, day, question.id, movieId]);
    // "Also put it in my diary": one short public answer, only when the film is not there yet.
    if (enjoyment) {
      await client.query(`INSERT INTO diary_entries(user_id, movie_id, note, watched_on, visibility, enjoyment)
        SELECT $1, $2, '', LEAST($3::date, CURRENT_DATE), 'public', $4
        WHERE NOT EXISTS (SELECT 1 FROM diary_entries de WHERE de.user_id = $1 AND de.movie_id = $2)`, [viewerId, movieId, day, enjoyment]);
    }
  });
  return dailyFor(viewerId, day);
}

export async function clearDaily(viewerId: number, day: string) {
  await pool.query('DELETE FROM daily_answers WHERE user_id = $1 AND day = $2::date', [viewerId, day]);
  return dailyFor(viewerId, day);
}

/** A viewing from exactly a month, half a year, or whole years ago: the oldest that matches. */
export async function memoryFor(viewerId: number, day: string) {
  const result = await pool.query(`SELECT de.id, de.movie_id, de.watched_on::text, de.enjoyment, de.note, m.title, m.poster_path, m.release_date::text
    FROM diary_entries de JOIN movies m ON m.id = de.movie_id
    WHERE de.user_id = $1 AND de.watched_on < $2::date AND (
      de.watched_on = ($2::date - INTERVAL '1 month')::date OR de.watched_on = ($2::date - INTERVAL '6 months')::date
      OR (de.watched_on <= ($2::date - INTERVAL '1 year')::date AND to_char(de.watched_on, 'MM-DD') = to_char($2::date, 'MM-DD')))
    ORDER BY de.watched_on, de.id LIMIT 1`, [viewerId, day]);
  const row = result.rows[0];
  if (!row) return null;
  const then = new Date(`${row.watched_on}T00:00:00Z`), now = new Date(`${day}T00:00:00Z`);
  const months = (now.getUTCFullYear() - then.getUTCFullYear()) * 12 + now.getUTCMonth() - then.getUTCMonth();
  return { years: Math.floor(months / 12), months: months % 12,
    entry: { id: Number(row.id), movie_id: Number(row.movie_id), title: row.title, poster_path: row.poster_path, release_date: row.release_date,
      watched_on: row.watched_on, enjoyment: row.enjoyment, note: row.note } };
}
