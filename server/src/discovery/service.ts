/**
 * Reads what the discovery engine is allowed to know for one viewer, and turns
 * its answers back into people, films and words.
 *
 * What goes in: the viewer's own responses (private ones included, for the
 * viewer alone), everyone else's public responses, the follows around the
 * viewer, and recommendations the viewer took part in. Blocks and moderation
 * apply to every row. Nothing private to another person is ever loaded.
 */
import pool from '../config/database';
import { visiblePerson, visibleResponse } from '../services/communitySafety';
import { EMOTION_KEYS, EmotionKey } from '../services/emotionalLearning';
import { Community, Landing, Path, Reason, Seen, SharedFilm, Verdict, films, people, recipients, ties, voices } from './engine';

interface ResponseRow extends Record<EmotionKey, number> {
  id: number; user_id: number; movie_id: number; enjoyment: Verdict | null; visibility: 'public' | 'private';
}
interface FilmCard { id: number; title: string; release_date: string | null; poster_path: string | null }

/** The words a person chose, strongest first. The stored numbers only carry the order. */
const feelingsOf = (row: Record<EmotionKey, number>): EmotionKey[] => EMOTION_KEYS.filter(key => Number(row[key]) >= 0.06)
  .sort((a, b) => Number(row[b]) - Number(row[a]) || a.localeCompare(b)).slice(0, 3);

/**
 * How many people are read for one viewer beyond those they follow, are followed by, or have exchanged a film with.
 * In a community smaller than this, everyone is read and nothing changes. In a larger one, the people kept are those
 * with the most films in common with the viewer and the friends of friends reached through the most people:
 * the ones the engine would trust most anyway. Without a limit every request read every public response.
 */
export const reach = { shared: 200, friendsOfFriends: 200 };

export async function loadCommunity(viewerId: number) {
  // Only what the engine compares is read here: who, which film, the verdict and the feelings. Names, titles and
  // words are fetched afterwards for the few things that are shown (see `complete`), which also re-checks that
  // each may still be seen. Oldest first, so a row's position is its age and the latest response to a film wins.
  const responses = await pool.query<ResponseRow>(`WITH mine AS (SELECT DISTINCT movie_id FROM diary_entries WHERE user_id = $1),
      direct AS (SELECT followed_id AS id FROM follows WHERE follower_id = $1
        UNION SELECT follower_id FROM follows WHERE followed_id = $1
        UNION SELECT CASE WHEN sender_id = $1 THEN recipient_id ELSE sender_id END FROM film_suggestions WHERE recipient_id = $1 OR (sender_id = $1 AND origin = 'sent')),
      fof AS (SELECT f2.followed_id AS id FROM follows f1 JOIN follows f2 ON f2.follower_id = f1.followed_id
        WHERE f1.follower_id = $1 AND f2.followed_id <> $1 GROUP BY f2.followed_id ORDER BY COUNT(*) DESC, f2.followed_id LIMIT $3),
      shared AS (SELECT de.user_id AS id FROM diary_entries de JOIN mine ON mine.movie_id = de.movie_id
        WHERE de.visibility = 'public' AND de.user_id <> $1 GROUP BY de.user_id ORDER BY COUNT(DISTINCT de.movie_id) DESC, de.user_id LIMIT $2),
      -- Blocks and restricted accounts are settled here, once for each person, not once for each of their responses.
      near AS (SELECT c.id FROM (SELECT id FROM direct UNION SELECT id FROM fof UNION SELECT id FROM shared) c WHERE ${visiblePerson('$1', 'c.id')}
        UNION SELECT $1::int)
    SELECT de.id, de.user_id, de.movie_id, de.enjoyment, de.visibility,
      de.neutral::float, de.happy::float, de.sad::float, de.angry::float, de.fearful::float, de.disgusted::float, de.surprised::float
    FROM diary_entries de
    WHERE de.user_id IN (SELECT id FROM near) AND (de.visibility = 'public' OR de.user_id = $1)
      AND NOT EXISTS (SELECT 1 FROM moderation_actions removed WHERE removed.target_kind = 'response' AND removed.target_id = de.id)
    ORDER BY de.watched_on, de.created_at, de.id`, [viewerId, reach.shared, reach.friendsOfFriends]);
  // Three reads that each use an index, in place of one condition joined by OR that reads every follow.
  const follows = await pool.query<{ follower_id: number; followed_id: number }>(`SELECT f.follower_id, f.followed_id FROM (
      SELECT follower_id, followed_id FROM follows WHERE follower_id = $1
      UNION SELECT follower_id, followed_id FROM follows WHERE followed_id = $1
      UNION SELECT f2.follower_id, f2.followed_id FROM follows f1 JOIN follows f2 ON f2.follower_id = f1.followed_id WHERE f1.follower_id = $1) f
    WHERE ${visiblePerson('$1', 'f.follower_id')} AND ${visiblePerson('$1', 'f.followed_id')}`, [viewerId]);
  // A recommendation counts once the person it was for has said how it went. The sender only ever
  // learns that from a reply; the recipient also knows their own verdict in their diary.
  const landed = await pool.query<{ sender_id: number; recipient_id: number; movie_id: number; verdict: Verdict | null }>(`SELECT s.sender_id, s.recipient_id, s.movie_id,
      COALESCE(r.enjoyment, CASE WHEN s.recipient_id = $1 THEN (SELECT own.enjoyment FROM diary_entries own
        WHERE own.user_id = $1 AND own.movie_id = s.movie_id AND own.enjoyment IS NOT NULL
        ORDER BY own.watched_on DESC, own.created_at DESC, own.id DESC LIMIT 1) END) AS verdict
    FROM film_suggestions s LEFT JOIN suggestion_replies r ON r.suggestion_id = s.id
    WHERE ((s.recipient_id = $1) OR (s.sender_id = $1 AND s.origin = 'sent'))
      AND ${visiblePerson('$1', '(CASE WHEN s.sender_id = $1 THEN s.recipient_id ELSE s.sender_id END)')}`, [viewerId]);
  // Not offered again: films the viewer set aside, and films already waiting for them, sent by someone or saved.
  const hidden = await pool.query<{ movie_id: number }>(`SELECT movie_id FROM discovery_hidden WHERE user_id = $1
    UNION SELECT movie_id FROM saved_films WHERE user_id = $1
    UNION SELECT movie_id FROM film_suggestions WHERE recipient_id = $1`, [viewerId]);

  const own: Seen[] = [], others: Seen[] = [];
  responses.rows.forEach((row, index) => {
    const seen: Seen = { id: Number(row.id), personId: Number(row.user_id), filmId: Number(row.movie_id), feelings: feelingsOf(row), verdict: row.enjoyment, at: index };
    if (seen.personId === viewerId) own.push(seen);
    else if (row.visibility === 'public') others.push(seen);
  });
  const graph = new Map<number, Set<number>>();
  for (const row of follows.rows) { const a = Number(row.follower_id), set = graph.get(a) ?? new Set<number>(); set.add(Number(row.followed_id)); graph.set(a, set); }
  const landings: Landing[] = landed.rows.filter(row => row.verdict)
    .map(row => ({ fromId: Number(row.sender_id), toId: Number(row.recipient_id), filmId: Number(row.movie_id), verdict: row.verdict! }));
  const community: Community = { viewerId, own, others, follows: graph, landings, hidden: new Set(hidden.rows.map(row => Number(row.movie_id))) };
  return { community, names: new Map<number, string>(), filmCards: new Map<number, FilmCard & { overview: string }>(), notes: new Map<number, string>() };
}

type Loaded = Awaited<ReturnType<typeof loadCommunity>>;

/**
 * Fetch the names, films and words for what is about to be shown, as they are now.
 * A person who can no longer be seen gets no name, and a response that is no longer public gets no words.
 */
async function complete(loaded: Loaded, viewerId: number, personIds: Iterable<number>, filmIds: Iterable<number>, responseIds: Iterable<number> = []) {
  const people = [...new Set(personIds)].filter(id => !loaded.names.has(id));
  if (people.length) {
    const found = await pool.query<{ id: number; username: string }>(`SELECT u.id, u.username FROM users u WHERE u.id = ANY($2::int[]) AND ${visiblePerson('$1', 'u.id')}`, [viewerId, people]);
    for (const row of found.rows) loaded.names.set(Number(row.id), row.username);
  }
  const missing = [...new Set(filmIds)].filter(id => !loaded.filmCards.has(id));
  if (missing.length) {
    const found = await pool.query<FilmCard & { overview: string | null }>('SELECT id, title, release_date::text, poster_path, overview FROM movies WHERE id = ANY($1::int[])', [missing]);
    for (const row of found.rows) loaded.filmCards.set(Number(row.id), { ...row, id: Number(row.id), overview: row.overview || '' });
  }
  const responses = [...new Set(responseIds)].filter(id => !loaded.notes.has(id));
  if (responses.length) {
    const found = await pool.query<{ id: number; note: string }>(`SELECT de.id, de.note FROM diary_entries de
      WHERE de.id = ANY($2::bigint[]) AND de.visibility = 'public' AND ${visibleResponse('$1')}`, [viewerId, responses]);
    for (const row of found.rows) loaded.notes.set(Number(row.id), row.note ?? '');
  }
}

const filmOf = (loaded: Loaded, id: number): FilmCard => { const { overview: _overview, ...card } = loaded.filmCards.get(id) ?? { id, title: '', release_date: null, poster_path: null, overview: '' }; return card; };
const sharedOf = (loaded: Loaded, film: SharedFilm) => ({ film: filmOf(loaded, film.filmId), feelings: film.feelings,
  own_response_id: film.ownId, their_response_id: film.theirId, own_enjoyment: film.ownVerdict, their_enjoyment: film.theirVerdict });
const reasonOf = (loaded: Loaded, reason: Reason) => reason.kind === 'landed' ? { kind: reason.kind, film: filmOf(loaded, reason.filmId), enjoyment: reason.verdict }
  : reason.kind === 'shared' ? { kind: reason.kind, ...sharedOf(loaded, reason.film) }
  : reason.kind === 'friend' ? { kind: reason.kind, through: reason.through.filter(id => loaded.names.has(id)).map(id => ({ id, username: loaded.names.get(id)! })) }
  : { kind: reason.kind };
const reasonFilms = (paths: Path[]) => paths.flatMap(path => path.reason.kind === 'landed' ? [path.reason.filmId] : path.reason.kind === 'shared' ? [path.reason.film.filmId] : []);

export async function filmsFor(viewerId: number, limit = 12, offset = 0) {
  const loaded = await loadCommunity(viewerId);
  const known = ties(loaded.community);
  const all = films(loaded.community, undefined, known);
  const page = all.slice(offset, offset + limit);
  const shown = page.flatMap(pick => pick.paths.slice(0, 3));
  await complete(loaded, viewerId,
    [...shown.map(path => path.personId), ...page.flatMap(pick => pick.against), ...shown.flatMap(path => path.reason.kind === 'friend' ? path.reason.through : [])],
    [...page.map(pick => pick.filmId), ...page.flatMap(pick => reasonFilms(pick.paths))], shown.map(path => path.responseId));
  return {
    films: page.map(pick => {
      const card = loaded.filmCards.get(pick.filmId) ?? { id: pick.filmId, title: '', release_date: null, poster_path: null, overview: '' };
      return { film: { id: card.id, title: card.title, release_date: card.release_date, poster_path: card.poster_path, overview: card.overview },
        // Three voices are shown; the count says how many more there are.
        paths: pick.paths.slice(0, 3).map(path => ({ person: { id: path.personId, username: loaded.names.get(path.personId) ?? '' },
          response: { id: path.responseId, note: loaded.notes.get(path.responseId) ?? '', enjoyment: path.verdict, feelings: path.feelings },
          reason: reasonOf(loaded, path.reason) })),
        more: Math.max(0, pick.paths.length - 3),
        against: pick.against.map(personId => ({ id: personId, username: loaded.names.get(personId) ?? '' })) };
    }),
    nextOffset: offset + limit < all.length ? offset + limit : null,
    total: all.length,
    // With nobody to go through yet, a client offers the first steps instead of an empty list.
    connected: known.some(tie => tie.weight > 0),
    diary: loaded.community.own.length,
  };
}

export async function introductionsFor(viewerId: number, limit = 12) {
  const loaded = await loadCommunity(viewerId);
  const found = people(loaded.community).slice(0, limit);
  const latest = new Map<number, Seen>();
  for (const row of loaded.community.others) latest.set(row.personId, row);
  await complete(loaded, viewerId, found.flatMap(person => [person.personId, ...person.mutuals]),
    found.flatMap(person => [...(person.shared ? [person.shared.filmId] : []), ...(latest.has(person.personId) ? [latest.get(person.personId)!.filmId] : [])]));
  const bios = await pool.query<{ id: number; bio: string | null }>('SELECT id, bio FROM users WHERE id = ANY($1::int[])', [found.map(person => person.personId)]);
  const bio = new Map(bios.rows.map(row => [Number(row.id), row.bio || '']));
  return { people: found.filter(person => loaded.names.has(person.personId)).map(person => {
    const last = latest.get(person.personId);
    return { id: person.personId, username: loaded.names.get(person.personId)!, bio: bio.get(person.personId) ?? '', following: false, follows_you: person.followsYou,
      shared: person.shared ? { ...sharedOf(loaded, person.shared), count: person.sharedCount } : null,
      mutuals: person.mutuals.filter(id => loaded.names.has(id)).map(id => ({ id, username: loaded.names.get(id)! })),
      latest: last ? { response_id: last.id, film: filmOf(loaded, last.filmId), enjoyment: last.verdict } : null };
  }) };
}

export async function recipientsFor(viewerId: number, movieId: number, q = '') {
  const loaded = await loadCommunity(viewerId);
  // A recommendation can go to people who follow the sender, as everywhere else.
  const eligible = await pool.query<{ id: number; username: string; bio: string | null }>(`SELECT u.id, u.username, u.bio FROM follows f JOIN users u ON u.id = f.follower_id
    WHERE f.followed_id = $1 AND POSITION(LOWER($2) IN LOWER(u.username)) > 0 AND ${visiblePerson('$1', 'u.id')} ORDER BY u.username LIMIT 200`, [viewerId, q]);
  const byId = new Map(eligible.rows.map(row => [Number(row.id), row]));
  const wrote = new Set(loaded.community.others.filter(row => row.filmId === movieId).map(row => row.personId));
  const ordered = recipients(loaded.community, movieId, [...byId.keys()]);
  await complete(loaded, viewerId, [], ordered.flatMap(person => person.reason?.kind === 'returned' ? [person.reason.filmId] : person.reason?.kind === 'shared' ? [person.reason.film.filmId] : []));
  return { people: ordered.slice(0, 50).map(person => {
    const row = byId.get(person.personId)!;
    return { id: person.personId, username: row.username, bio: row.bio || '',
      reason: !person.reason ? null : person.reason.kind === 'returned' ? { kind: person.reason.kind, film: filmOf(loaded, person.reason.filmId), enjoyment: person.reason.verdict }
        : { kind: person.reason.kind, ...sharedOf(loaded, person.reason.film) } };
  }),
    // People who can receive it but have already written about this film in public.
    wrote: [...wrote].filter(id => byId.has(id)).map(id => ({ id, username: byId.get(id)!.username })) };
}

/**
 * The films most people here have written about in public, most first. The same for everyone, so it is worked out
 * once and kept for a few minutes: counting it afresh reads every public response, and a newcomer's first screen
 * waits on it. It names films only, never people, so keeping it reveals nothing.
 */
let written: { at: number; films: (FilmCard & { responses: number })[] } | undefined;
const writtenFor = () => process.env.NODE_ENV === 'test' ? 0 : Math.max(0, Number(process.env.MOST_WRITTEN_SECONDS ?? 600)) * 1000;
export async function mostWritten(keepFor = writtenFor(), now = Date.now()) {
  if (written && now >= written.at && now - written.at < keepFor) return written.films;
  const result = await pool.query<FilmCard & { responses: number }>(`SELECT m.id, m.title, m.release_date::text, m.poster_path, top.responses
    FROM (SELECT de.movie_id, COUNT(DISTINCT de.user_id)::int AS responses FROM diary_entries de
        WHERE de.visibility = 'public' AND NOT EXISTS (SELECT 1 FROM moderation_actions removed WHERE (removed.target_kind = 'response' AND removed.target_id = de.id)
          OR (removed.target_kind = 'person' AND removed.target_id = de.user_id))
        GROUP BY de.movie_id ORDER BY responses DESC, de.movie_id LIMIT 300) top
    JOIN movies m ON m.id = top.movie_id WHERE m.poster_path IS NOT NULL ORDER BY top.responses DESC, m.id`);
  written = { at: now, films: result.rows.map(film => ({ ...film, id: Number(film.id), responses: Number(film.responses) })) };
  return written.films;
}

/**
 * Films to ask a newcomer about: the ones most people here have written about, which the viewer has not.
 * Answers to these are what first connect a person to others.
 */
export async function starterFor(viewerId: number, limit = 18) {
  const films = await mostWritten();
  // What the viewer has already dealt with, in one indexed read each.
  const dealt = await pool.query<{ movie_id: number }>(`SELECT movie_id FROM diary_entries WHERE user_id = $1
    UNION SELECT movie_id FROM discovery_hidden WHERE user_id = $1
    UNION SELECT movie_id FROM saved_films WHERE user_id = $1
    UNION SELECT movie_id FROM film_suggestions WHERE recipient_id = $1`, [viewerId]);
  const skip = new Set(dealt.rows.map(row => Number(row.movie_id)));
  let offered = films.filter(film => !skip.has(film.id)).slice(0, limit);
  // A small or new community may not have written about enough films: fill the rest from the shelf.
  if (offered.length < limit) {
    const more = await pool.query<FilmCard>(`SELECT m.id, m.title, m.release_date::text, m.poster_path FROM movies m
      WHERE m.poster_path IS NOT NULL AND NOT (m.id = ANY($1::int[])) ORDER BY m.id LIMIT $2`, [[...skip, ...offered.map(film => film.id)], limit - offered.length]);
    offered = [...offered, ...more.rows.map(film => ({ ...film, id: Number(film.id), responses: 0 }))];
  }
  return { films: offered.map(({ responses: _responses, ...film }) => film) };
}

/** What the people the viewer has something in common with made of one film. */
export async function voicesFor(viewerId: number, movieId: number) {
  const loaded = await loadCommunity(viewerId);
  const found = voices(loaded.community, movieId).slice(0, 12);
  await complete(loaded, viewerId, found.flatMap(path => [path.personId, ...(path.reason.kind === 'friend' ? path.reason.through : [])]), reasonFilms(found), found.map(path => path.responseId));
  return { voices: found.map(path => ({ person: { id: path.personId, username: loaded.names.get(path.personId) ?? '' },
    response: { id: path.responseId, note: loaded.notes.get(path.responseId) ?? '', enjoyment: path.verdict, feelings: path.feelings }, reason: reasonOf(loaded, path.reason) })) };
}

/** What connects the viewer to one person: the closest film both responded to, friends in common, picks that landed either way. */
export async function tieFor(viewerId: number, username: string) {
  const person = await pool.query<{ id: number }>(`SELECT u.id FROM users u WHERE LOWER(u.username) = LOWER($2) AND ${visiblePerson('$1', 'u.id')}`, [viewerId, username]);
  if (!person.rowCount) return null;
  const loaded = await loadCommunity(viewerId);
  const tie = ties(loaded.community).find(item => item.personId === Number(person.rows[0].id));
  const shared = tie?.shared.find(film => (film.match ?? 0) > 0) ?? tie?.shared[0] ?? null;
  const landed = tie?.landed.find(l => l.verdict === 'loved') ?? tie?.landed.find(l => l.verdict === 'liked') ?? null;
  const returned = tie?.returned.find(l => l.verdict === 'loved') ?? tie?.returned.find(l => l.verdict === 'liked') ?? null;
  await complete(loaded, viewerId, tie?.mutuals ?? [], [shared?.filmId, landed?.filmId, returned?.filmId].filter((id): id is number => id !== undefined));
  return { shared: shared ? { ...sharedOf(loaded, shared), count: tie!.shared.length } : null,
    mutuals: (tie?.mutuals ?? []).filter(id => loaded.names.has(id)).map(id => ({ id, username: loaded.names.get(id)! })),
    landed: landed ? { film: filmOf(loaded, landed.filmId), enjoyment: landed.verdict } : null,
    returned: returned ? { film: filmOf(loaded, returned.filmId), enjoyment: returned.verdict } : null };
}

/**
 * The people the viewer has a film in common with, closest first, each with how many films and the closest one's title.
 * This is what orders the People list and names the film on a person's page.
 */
export async function sharedWith(viewerId: number | null) {
  if (!viewerId) return [];
  const loaded = await loadCommunity(viewerId);
  const found = ties(loaded.community).filter(tie => tie.shared.length > 0).sort((a, b) => b.weight - a.weight || a.personId - b.personId);
  const closest = (tie: (typeof found)[number]) => tie.shared.find(film => (film.match ?? 0) > 0) ?? tie.shared[0];
  await complete(loaded, viewerId, [], found.map(tie => closest(tie).filmId));
  return found.map(tie => ({ id: tie.personId, sharedFilms: tie.shared.length, sharedFilmTitle: loaded.filmCards.get(closest(tie).filmId)?.title ?? null }));
}

/** Films the viewer set aside, latest first, so a slip can be taken back later. */
export async function hiddenFor(viewerId: number) {
  const result = await pool.query<FilmCard>(`SELECT m.id, m.title, m.release_date::text, m.poster_path FROM discovery_hidden h JOIN movies m ON m.id = h.movie_id
    WHERE h.user_id = $1 ORDER BY h.created_at DESC, m.id LIMIT 200`, [viewerId]);
  return { films: result.rows.map(film => ({ ...film, id: Number(film.id) })) };
}

export async function hide(viewerId: number, movieId: number) {
  await pool.query('INSERT INTO discovery_hidden(user_id, movie_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [viewerId, movieId]);
}
export async function unhide(viewerId: number, movieId: number) {
  await pool.query('DELETE FROM discovery_hidden WHERE user_id = $1 AND movie_id = $2', [viewerId, movieId]);
}
