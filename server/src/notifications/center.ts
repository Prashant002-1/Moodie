/**
 * The notification centre: what a person is told, read and unread, and what goes to their phone.
 *
 * Other code calls `notify` when something happens that someone should hear about. Nothing is rendered then:
 * a row holds who and which film, and the words are read again whenever the row is shown or sent. A block,
 * a deleted reply or a response made private therefore changes or removes the notification at once.
 */
import pool, { DatabaseClient } from '../config/database';
import { visiblePerson } from '../services/communitySafety';
import { questionFor } from '../services/daily';
import { Category, Kind, categories, categoryOf } from './policy';

export interface NewNotification {
  userId: number;
  kind: Kind;
  /** Defaults to the kind's own category. A notification that asks someone back borrows a kind and is counted as 'return'. */
  category?: Category;
  count?: number;
  actorId?: number | null;
  entryId?: number | null;
  suggestionId?: number | null;
  movieId?: number | null;
  /** One row per person and key. */
  key: string;
  data?: Record<string, unknown>;
  /**
   * What a repeat does. 'count' adds one and makes the row new again (likes: the count is everyone).
   * 'fresh' does the same but starts from one again once the row has been read (messages, comments: the count is what is new).
   * 'keep', the default, leaves the row as it is.
   */
  again?: 'count' | 'fresh' | 'keep';
}

/**
 * Record that someone should be told something. Never tells a person about themselves, and never across a block.
 * Safe to call inside the transaction that made the change.
 */
export async function notify(client: DatabaseClient, n: NewNotification) {
  if (n.actorId && n.actorId === n.userId) return 0;
  const counted = n.again === 'fresh' ? 'CASE WHEN notifications.read_at IS NULL THEN notifications.count + 1 ELSE 1 END' : 'notifications.count + 1';
  const repeat = n.again === 'count' || n.again === 'fresh'
    ? `DO UPDATE SET count = ${counted}, actor_id = EXCLUDED.actor_id, data = EXCLUDED.data, updated_at = CURRENT_TIMESTAMP,
        read_at = NULL, opened_at = NULL, push_state = 'pending', push_reason = NULL, push_after = NULL, push_claimed_at = NULL`
    : 'DO NOTHING';
  const result = await client.query(`INSERT INTO notifications(user_id, kind, category, actor_id, entry_id, suggestion_id, movie_id, dedupe_key, data, count)
    SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10
    WHERE $4::int IS NULL OR (${visiblePerson('$1', '$4::int')})
    ON CONFLICT (user_id, dedupe_key) ${repeat} RETURNING id`,
  [n.userId, n.kind, n.category ?? categoryOf[n.kind], n.actorId ?? null, n.entryId ?? null, n.suggestionId ?? null, n.movieId ?? null, n.key, JSON.stringify(n.data ?? {}), Math.max(1, n.count ?? 1)]);
  return result.rows.length;
}

/** Take a notification back: an unlike, an unfollow. With `count`, one of several is taken away and the row stays. */
export async function retract(client: DatabaseClient, userId: number, key: string, mode: 'whole' | 'count' = 'whole') {
  if (mode === 'count') {
    const left = await client.query('UPDATE notifications SET count = count - 1 WHERE user_id = $1 AND dedupe_key = $2 AND count > 1 RETURNING id', [userId, key]);
    if (left.rowCount) return;
  }
  await client.query('DELETE FROM notifications WHERE user_id = $1 AND dedupe_key = $2', [userId, key]);
}

interface Row {
  id: number; user_id: number; kind: Kind; category: Category; count: number; data: Record<string, any>;
  created_at: string; updated_at: string; read_at: string | null; opened_at: string | null;
  actor_id: number | null; actor: string | null; entry_id: number | null; suggestion_id: number | null;
  film_id: number | null; film: string | null; poster_path: string | null;
  reason: string | null; origin: string | null; sender: string | null;
  reply_note: string | null; reply_enjoyment: string | null; reply_spoilers: boolean | null;
  message: string | null; message_spoilers: boolean | null; comment: string | null;
  entry_note: string | null; entry_enjoyment: string | null; entry_owner: string | null;
}

/**
 * Everything needed to say a notification in words, read now. Ends inside its WHERE clause.
 * A row whose person can no longer be seen, or whose response is no longer public, is left out.
 */
const source = `SELECT n.id, n.user_id, n.kind, n.category, n.count, n.data, n.created_at, n.updated_at, n.read_at, n.opened_at,
    n.actor_id, actor.username AS actor, n.entry_id, n.suggestion_id,
    m.id AS film_id, m.title AS film, m.poster_path,
    s.reason, s.origin, sender.username AS sender,
    CASE WHEN r.contains_spoilers THEN NULL ELSE r.note END AS reply_note, r.enjoyment AS reply_enjoyment, r.contains_spoilers AS reply_spoilers,
    (SELECT sm.body FROM suggestion_messages sm WHERE sm.suggestion_id = n.suggestion_id AND sm.user_id = n.actor_id AND NOT sm.contains_spoilers ORDER BY sm.id DESC LIMIT 1) AS message,
    (SELECT sm.contains_spoilers FROM suggestion_messages sm WHERE sm.suggestion_id = n.suggestion_id AND sm.user_id = n.actor_id ORDER BY sm.id DESC LIMIT 1) AS message_spoilers,
    (SELECT ec.body FROM entry_comments ec WHERE ec.entry_id = n.entry_id AND ec.user_id = n.actor_id
      AND NOT EXISTS (SELECT 1 FROM moderation_actions ma WHERE ma.target_kind = 'comment' AND ma.target_id = ec.id) ORDER BY ec.id DESC LIMIT 1) AS comment,
    de.note AS entry_note, de.enjoyment AS entry_enjoyment, owner.username AS entry_owner
  FROM notifications n
  LEFT JOIN users actor ON actor.id = n.actor_id
  LEFT JOIN diary_entries de ON de.id = n.entry_id
  LEFT JOIN users owner ON owner.id = de.user_id
  LEFT JOIN film_suggestions s ON s.id = n.suggestion_id
  LEFT JOIN users sender ON sender.id = s.sender_id
  LEFT JOIN suggestion_replies r ON r.suggestion_id = n.suggestion_id
  LEFT JOIN movies m ON m.id = COALESCE(n.movie_id, de.movie_id, s.movie_id)
  WHERE (n.actor_id IS NULL OR ${visiblePerson('n.user_id', 'n.actor_id')})
    AND (n.entry_id IS NULL OR ((de.user_id = n.user_id OR de.visibility = 'public')
      AND NOT EXISTS (SELECT 1 FROM moderation_actions ma WHERE ma.target_kind = 'response' AND ma.target_id = de.id)))`;

const clip = (text: string | null | undefined, length = 140) => { const flat = (text ?? '').replace(/\s+/g, ' ').trim(); return flat.length > length ? `${flat.slice(0, length - 1).trimEnd()}…` : flat; };
const listed = (names: string[], more = 0) => { const all = more > 0 ? [...names, `${more} more`] : names; return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`; };
const verdicts: Record<string, string> = { loved: 'Loved it', liked: 'Liked it', mixed: 'Mixed', not_for_me: 'Not for me' };
const madeOfIt: Record<string, string> = { loved: 'loved', liked: 'liked', mixed: 'was mixed on', not_for_me: 'did not take to' };
const feelingWords: Record<string, string> = { neutral: 'stillness', happy: 'joy', sad: 'melancholy', angry: 'friction', fearful: 'tension', disgusted: 'unease', surprised: 'wonder' };

export type Link = { kind: 'suggestion'; id: number } | { kind: 'response'; id: number } | { kind: 'member'; username: string }
  | { kind: 'daily'; day: string } | { kind: 'film'; id: number } | { kind: 'suggestions' } | { kind: 'starter' } | { kind: 'home' };

/** Why a film is offered through someone, as one sentence. The same words the app shows on the film. */
export function whySentence(why: Record<string, any> | undefined, person: string) {
  if (!why) return '';
  if (why.kind === 'landed') return `You ${why.enjoyment === 'loved' ? 'loved' : 'liked'} ${why.film}, which came from ${person}.`;
  if (why.kind === 'shared') {
    const words = (why.feelings as string[] | undefined ?? []).map(key => feelingWords[key] ?? key);
    return words.length ? `You both felt ${listed(words)} after ${why.film}.` : `You both wrote about ${why.film}.`;
  }
  if (why.kind === 'friend' && Array.isArray(why.through) && why.through.length) return `${listed(why.through.slice(0, 2), why.through.length - 2)} ${why.through.length === 1 ? 'follows' : 'follow'} ${person}.`;
  return '';
}

/** A notification in words. The person and the film lead; nothing is said that the person could not see in the app. */
export function render(row: Row): { title: string; body: string; link: Link } {
  const actor = row.actor ?? 'Someone', film = row.film ?? 'a film', others = Math.max(0, row.count - 1);
  switch (row.kind) {
    case 'recommendation': return { title: `${actor} thought of you`, body: [row.film, clip(row.reason)].filter(Boolean).join('. '), link: { kind: 'suggestion', id: row.suggestion_id! } };
    case 'reply': return { title: `${actor} told you how ${film} landed`, body: [verdicts[row.reply_enjoyment ?? ''], clip(row.reply_note)].filter(Boolean).join('. ') || 'Open to read their reply.', link: { kind: 'suggestion', id: row.suggestion_id! } };
    case 'message': return { title: `${actor} on ${film}`, body: row.count > 1 ? `${row.count} new messages.` : clip(row.message) || 'A new message.', link: { kind: 'suggestion', id: row.suggestion_id! } };
    case 'reminder': return { title: `You asked to be reminded: ${film}`, body: [row.sender ? `From ${row.sender}` : '', clip(row.reason)].filter(Boolean).join('. '), link: { kind: 'suggestion', id: row.suggestion_id! } };
    // Someone who joined through a link the person made is told apart from a follow out of nowhere.
    case 'follow': return { title: `${actor} follows you`, body: row.data.link ? `They kept ${row.data.link} from your link.` : row.data.shared ? `You both wrote about ${row.data.shared}.` : '', link: { kind: 'member', username: actor } };
    case 'like': return { title: others ? `${actor} and ${others === 1 ? '1 other' : `${others} others`} liked your response` : `${actor} liked your response`, body: film, link: { kind: 'response', id: row.entry_id! } };
    case 'comment': return { title: `${actor} commented on ${film}`, body: row.count > 1 ? `${row.count} new comments.` : clip(row.comment), link: { kind: 'response', id: row.entry_id! } };
    case 'circle_response': {
      const why = row.data.waiting ? `It is waiting for you${row.data.from ? `, from ${row.data.from}` : ''}.` : row.data.saved ? 'You saved it.' : '';
      return { title: `${actor} ${madeOfIt[row.entry_enjoyment ?? ''] ?? 'wrote about'} ${film}`, body: [why, clip(row.entry_note)].filter(Boolean).join(' '), link: { kind: 'response', id: row.entry_id! } };
    }
    case 'question_answers': {
      const names = row.data.names as string[] | undefined ?? [], prompt = row.data.day ? questionFor(row.data.day).prompt : '';
      return { title: 'Today’s question', body: `${listed(names.slice(0, 2), Math.max(0, row.count - 2))} ${row.count === 1 ? 'has' : 'have'} answered. ${prompt}`.trim(), link: { kind: 'daily', day: row.data.day } };
    }
    case 'path': return { title: `${actor} ${madeOfIt[row.entry_enjoyment ?? ''] ?? 'wrote about'} ${film}`, body: [whySentence(row.data.why, actor), clip(row.entry_note, 100)].filter(Boolean).join(' '), link: { kind: 'film', id: row.film_id! } };
    case 'memory': {
      const { years = 0, months = 0 } = row.data;
      const when = years >= 1 ? (years === 1 ? 'A year ago today' : `${years} years ago today`) : months === 6 ? 'Six months ago today' : months === 1 ? 'A month ago today' : `${months} months ago today`;
      return { title: when, body: [`You watched ${film}`, verdicts[row.entry_enjoyment ?? '']].filter(Boolean).join('. ') + '.', link: { kind: 'response', id: row.entry_id! } };
    }
    case 'waiting': {
      const names = row.data.names as string[] | undefined ?? [];
      return { title: row.count === 1 ? `${film} is waiting for you` : `${row.count} films are waiting for you`, body: names.length ? `From ${listed(names.slice(0, 2), names.length - 2)}.` : '', link: { kind: 'suggestions' } };
    }
    // Says what was decided, never who was reported or what they wrote.
    case 'report_outcome': return row.data.outcome === 'removed'
      ? { title: 'Thank you for your report', body: 'It was reviewed, and what you reported has been removed.', link: { kind: 'home' } }
      : { title: 'Thank you for your report', body: 'It was reviewed and left in place: it does not break the guidelines. You can block the person if you would rather not see them.', link: { kind: 'home' } };
    case 'tonight': return { title: `${actor} is watching ${film} tonight`, body: row.reason ? `You said: ${clip(row.reason, 110)}` : 'You recommended it.', link: { kind: 'suggestion', id: row.suggestion_id! } };
    case 'announcement': return { title: clip(String(row.data.title ?? 'A note from Moodie'), 80), body: clip(String(row.data.body ?? ''), 300), link: { kind: 'home' } };
    case 'start': {
      const titles = row.data.titles as string[] | undefined ?? [];
      return { title: 'Seen any of these?', body: titles.length ? `${listed(titles)}. Say how they were and Moodie has somewhere to start.` : 'Say how a few films were and Moodie has somewhere to start.', link: { kind: 'starter' } };
    }
  }
}

const shape = (row: Row) => ({ id: Number(row.id), kind: row.kind, category: row.category, ...render(row), count: row.count, read: Boolean(row.read_at),
  created_at: row.updated_at, actor: row.actor_id && row.actor ? { id: Number(row.actor_id), username: row.actor } : null,
  film: row.film_id ? { id: Number(row.film_id), title: row.film!, poster_path: row.poster_path } : null });

/** The person's list, newest first. `before` is the id of the last row of the page before. */
export async function inbox(userId: number, limit = 30, before?: number) {
  const result = await pool.query<Row>(`${source} AND n.user_id = $1
      AND ($3::bigint IS NULL OR (n.updated_at, n.id) < (SELECT updated_at, id FROM notifications WHERE id = $3 AND user_id = $1))
    ORDER BY n.updated_at DESC, n.id DESC LIMIT $2`, [userId, limit + 1, before ?? null]);
  const rows = result.rows.slice(0, limit);
  return { notifications: rows.map(shape), next: result.rows.length > limit ? Number(rows[rows.length - 1].id) : null, unread: await unread(userId) };
}
/** One notification as it would be said now, or null when it no longer applies. */
export async function rendered(id: number) {
  const row = (await pool.query<Row>(`${source} AND n.id = $1`, [id])).rows[0];
  return row ? { row, ...render(row) } : null;
}
export async function unread(userId: number) {
  // Counted through the same filter as the list, so the number never includes something the person cannot see.
  return Number((await pool.query(`SELECT COUNT(*)::int AS n FROM (${source} AND n.user_id = $1 AND n.read_at IS NULL) shown`, [userId])).rows[0].n);
}
export async function markRead(userId: number, ids?: number[]) {
  await pool.query(`UPDATE notifications SET read_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND read_at IS NULL AND ($2::bigint[] IS NULL OR id = ANY($2::bigint[]))`, [userId, ids ?? null]);
  return unread(userId);
}
/** The person came in through this notification. That is the clearest sign it was worth sending. */
export async function markOpened(userId: number, id: number) {
  const result = await pool.query(`UPDATE notifications SET opened_at = COALESCE(opened_at, CURRENT_TIMESTAMP), read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
    WHERE id = $2 AND user_id = $1 RETURNING kind`, [userId, id]);
  return result.rows[0]?.kind as Kind | undefined;
}

export async function preferencesFor(userId: number) {
  const user = (await pool.query('SELECT push_notifications, timezone, quiet_start, quiet_end FROM users WHERE id = $1', [userId])).rows[0];
  const off = new Set((await pool.query<{ category: Category }>('SELECT category FROM notification_preferences WHERE user_id = $1 AND NOT push', [userId])).rows.map(row => row.category));
  return { push: Boolean(user.push_notifications), categories: categories.map(key => ({ key, push: !off.has(key) })),
    quiet: { start: Number(user.quiet_start), end: Number(user.quiet_end) }, timezone: user.timezone as string | null };
}
export const validTimezone = (zone: string) => { try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; } };
export async function setPreferences(userId: number, change: { categories?: Partial<Record<Category, boolean>>; quiet?: { start: number; end: number }; timezone?: string }) {
  await pool.transaction(async client => {
    for (const [category, push] of Object.entries(change.categories ?? {})) {
      await client.query(`INSERT INTO notification_preferences(user_id, category, push) VALUES ($1, $2, $3)
        ON CONFLICT (user_id, category) DO UPDATE SET push = EXCLUDED.push, updated_at = CURRENT_TIMESTAMP`, [userId, category, push]);
    }
    if (change.quiet) await client.query('UPDATE users SET quiet_start = $2, quiet_end = $3 WHERE id = $1', [userId, change.quiet.start, change.quiet.end]);
    if (change.timezone) await client.query('UPDATE users SET timezone = $2 WHERE id = $1', [userId, change.timezone]);
  });
  return preferencesFor(userId);
}

/** The hour of a person's day, 0 to 23, or null when Moodie does not know where they are. */
export function localHour(zone: string | null, at: Date) {
  if (!zone) return null;
  try { return Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(at)) % 24; } catch { return null; }
}
/** The person's own calendar day, YYYY-MM-DD. UTC when their timezone is not known. */
export function localDay(zone: string | null, at: Date) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at); }
  catch { return at.toISOString().slice(0, 10); }
}
