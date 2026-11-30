import { Response } from 'express';
import { failed } from '../middleware/requests';
import { z } from 'zod';
import pool from '../config/database';
import { AuthRequest } from '../middleware/auth';

import { visiblePerson, visibleResponse, visibleComment } from '../services/communitySafety';
import { sharedWith } from '../discovery/service';
import { notify, retract } from '../notifications/center';
import { overLimit } from '../services/rateLimit';
import { objectionable, REFUSED } from '../services/screening';

const commentBodySchema = z.object({ body: z.string().trim().min(1).max(1000) });
const pageQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), offset: z.coerce.number().int().min(0).default(0) });
const pageRows = <T>(rows: T[], limit?: number) => limit === undefined ? rows : rows.slice(0, limit);
const nextOffset = (rows: unknown[], limit: number | undefined, offset: number) => limit !== undefined && rows.length > limit ? offset + limit : null;


// `written` leaves out a verdict nobody wrote anything under: a stream is for words.
export const loadFeed = async (viewerId: number | null, limit = 24, offset = 0, scope = 'everyone', cursor?: { at: string; id: number }, written = false) => {
  const result = await pool.query(
    `SELECT de.id, de.user_id, de.movie_id, de.watched_on, de.note, de.visibility, de.created_at, de.enjoyment, de.highlights,
            to_char(de.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at,
            de.neutral::float, de.happy::float, de.sad::float, de.angry::float,
            de.fearful::float, de.disgusted::float, de.surprised::float,
            u.username, u.bio, m.title, m.poster_path, m.backdrop_path, m.release_date,
            em.asset_path AS expression_image_path,
            em.alt_text AS expression_image_alt,
            (SELECT COUNT(*)::int FROM entry_reactions er WHERE er.entry_id = de.id) AS like_count,
            CASE WHEN $1::int IS NULL THEN FALSE ELSE EXISTS(
              SELECT 1 FROM entry_reactions er WHERE er.entry_id = de.id AND er.user_id = $1
            ) END AS liked,
            (SELECT COUNT(*)::int FROM entry_comments ec WHERE ec.entry_id = de.id AND ${visibleComment('$1')}) AS comment_count,
            CASE WHEN $1::int IS NULL THEN FALSE ELSE EXISTS(
              SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followed_id = de.user_id
            ) END AS following
     FROM diary_entries de
     JOIN users u ON u.id = de.user_id
     JOIN movies m ON m.id = de.movie_id
     LEFT JOIN entry_media em ON em.entry_id = de.id AND em.kind = 'expression_photo'
     WHERE de.visibility = 'public' AND ${visibleResponse('$1')} AND ($4 <> 'following' OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followed_id = de.user_id))
       AND ($5::timestamp IS NULL OR (de.created_at, de.id) < ($5::timestamp, $6::bigint))
       AND (NOT $7::boolean OR TRIM(de.note) <> '' OR em.entry_id IS NOT NULL)
     ORDER BY de.created_at DESC, de.id DESC
     LIMIT $2 OFFSET $3`,
    [viewerId, limit, offset, scope, cursor?.at || null, cursor?.id || null, written],
  );
  return result.rows;
};

export const getFeed = async (req: AuthRequest, res: Response) => {
  try {
    const limit = z.coerce.number().int().min(1).max(60).default(24).parse(req.query.limit);
    const viewerId = req.user?.id || null;
    const offset = z.coerce.number().int().min(0).default(0).parse(req.query.offset);
    const scope = z.enum(['everyone', 'following']).default('everyone').parse(req.query.scope);
    let cursor: { at: string; id: number } | undefined;
    if (req.query.cursor !== undefined) {
      const encoded = z.string().max(200).regex(/^[A-Za-z0-9_-]+$/).parse(req.query.cursor);
      try {
        cursor = z.object({ at: z.string().datetime(), id: z.coerce.number().int().positive() }).parse(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')));
      } catch { return res.status(400).json({ error: 'Invalid feed cursor' }); }
    }
    const written = z.enum(['all', 'written']).default('all').parse(req.query.kind) === 'written';
    const entries = await loadFeed(viewerId, limit + 1, cursor ? 0 : offset, scope, cursor, written);
    const page = entries.slice(0, limit), last = page[page.length - 1];
    const nextCursor = entries.length > limit && last ? Buffer.from(JSON.stringify({ at: last.cursor_at, id: Number(last.id) })).toString('base64url') : null;
    res.json({ entries: page.map(({ cursor_at: _cursorAt, ...entry }) => entry), nextCursor, nextOffset: entries.length > limit ? offset + limit : null });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid feed query' });
    failed(res, error).json({ error: 'Community entries could not be loaded' });
  }
};

export const getFilmEntries = async (req: AuthRequest, res: Response) => {
  try {
    const movieId = z.coerce.number().int().positive().parse(req.params.movieId);
    const viewerId = req.user?.id || null;
    const { limit, offset } = pageQuerySchema.parse(req.query);
    const scope = z.enum(['everyone', 'following']).default('everyone').parse(req.query.scope);
    const result = await pool.query(
      `SELECT de.id, de.user_id, de.movie_id, de.watched_on, de.note, de.visibility, de.created_at, de.enjoyment, de.highlights,
              de.neutral::float, de.happy::float, de.sad::float, de.angry::float,
              de.fearful::float, de.disgusted::float, de.surprised::float,
              u.username, u.bio, m.title, m.poster_path, m.backdrop_path, m.release_date,
              em.asset_path AS expression_image_path,
              em.alt_text AS expression_image_alt,
              (SELECT COUNT(*)::int FROM entry_reactions er WHERE er.entry_id = de.id) AS like_count,
              CASE WHEN $2::int IS NULL THEN FALSE ELSE EXISTS(
                SELECT 1 FROM entry_reactions er WHERE er.entry_id = de.id AND er.user_id = $2
              ) END AS liked,
              (SELECT COUNT(*)::int FROM entry_comments ec WHERE ec.entry_id = de.id AND ${visibleComment('$2')}) AS comment_count,
              CASE WHEN $2::int IS NULL THEN FALSE ELSE EXISTS(
                SELECT 1 FROM follows f WHERE f.follower_id = $2 AND f.followed_id = de.user_id
              ) END AS following
       FROM diary_entries de
       JOIN users u ON u.id = de.user_id
       JOIN movies m ON m.id = de.movie_id
       LEFT JOIN entry_media em ON em.entry_id = de.id AND em.kind = 'expression_photo'
       WHERE de.visibility = 'public' AND de.movie_id = $1 AND ${visibleResponse('$2')}
         AND ($5 = 'everyone' OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=de.user_id))
       ORDER BY de.created_at DESC, de.id DESC LIMIT $3 OFFSET $4`,
      [movieId, viewerId, limit === undefined ? null : limit + 1, offset, scope],
    );
    const summary = await pool.query(`SELECT COUNT(*)::int AS total,
      AVG(de.neutral)::float AS neutral, AVG(de.happy)::float AS happy, AVG(de.sad)::float AS sad,
      AVG(de.angry)::float AS angry, AVG(de.fearful)::float AS fearful, AVG(de.disgusted)::float AS disgusted, AVG(de.surprised)::float AS surprised
      FROM diary_entries de WHERE de.movie_id=$1 AND de.visibility='public' AND ${visibleResponse('$2')}
      AND ($3='everyone' OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=de.user_id))`, [movieId, viewerId, scope]);
    const film = await pool.query('SELECT id,title,overview,release_date,poster_path,backdrop_path FROM movies WHERE id=$1', [movieId]);
    res.json({ entries: pageRows(result.rows, limit), nextOffset: nextOffset(result.rows, limit, offset), summary: summary.rows[0], film: film.rows[0] ?? null });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid film ID' });
    failed(res, error).json({ error: 'Public film entries could not be loaded' });
  }
};

/** How many people a list returns when the caller does not say. Nobody is ever sent everyone. */
const PEOPLE_PAGE = 60;
export const loadPeople = async (viewerId: number | null, query: { limit?: number; offset?: number; q?: string; scope?: 'all' | 'following' | 'discover' } = {}) => {
  const matchedPeople = await sharedWith(viewerId);
  const byId = new Map(matchedPeople.map(person => [person.id, person]));
  const term = (query.q ?? '').toLowerCase();
  const matchingSharedFilms = term ? matchedPeople.filter(person => person.sharedFilmTitle?.toLowerCase().includes(term)).map(person => person.id) : [];
  const notRemoved = `NOT EXISTS (SELECT 1 FROM moderation_actions removed WHERE removed.target_kind = 'response' AND removed.target_id = de.id)`;
  // The page of people is chosen first; what is shown about each is then read for those people only.
  // Before, every public response by everyone was read and grouped to produce thirty rows.
  const result = await pool.query(
      `WITH page AS (
         SELECT u.id, u.username, u.bio, array_position($2::int[], u.id) AS closeness,
                CASE WHEN $1::int IS NULL THEN FALSE ELSE EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followed_id = u.id) END AS following,
                CASE WHEN $1::int IS NULL THEN FALSE ELSE EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.followed_id = $1) END AS follows_you
         FROM users u
         WHERE ($1::int IS NULL OR u.id <> $1) AND ${visiblePerson('$1', 'u.id')}
           AND ($6 = 'all'
             OR ($6 = 'following' AND EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=u.id))
             OR ($6 = 'discover' AND NOT EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=u.id)))
           AND ($5 = '' OR POSITION($5 IN LOWER(u.username)) > 0 OR POSITION($5 IN LOWER(COALESCE(u.bio,''))) > 0 OR u.id=ANY($7::int[])
             OR POSITION($5 IN LOWER(COALESCE((SELECT m.title FROM diary_entries de JOIN movies m ON m.id = de.movie_id
               WHERE de.user_id = u.id AND de.visibility = 'public' AND ${notRemoved} ORDER BY de.watched_on DESC, de.created_at DESC LIMIT 1), ''))) > 0)
         ORDER BY closeness ASC NULLS LAST, following DESC, LOWER(u.username), u.id
         LIMIT $3 OFFSET $4)
       SELECT page.id, page.username, page.bio, stats.entries,
              (SELECT COUNT(*)::int FROM follows followers WHERE followers.followed_id = page.id AND ${visiblePerson('$1', 'followers.follower_id')}) AS followers,
              (SELECT COUNT(*)::int FROM follows following WHERE following.follower_id = page.id AND ${visiblePerson('$1', 'following.followed_id')}) AS following_count,
              stats.neutral, stats.happy, stats.sad, stats.angry, stats.fearful, stats.disgusted, stats.surprised,
              NULL::int AS shared_films, NULL::float AS pattern_overlap, NULL::text AS shared_film_title,
              latest.latest_movie_id, latest.latest_title, latest.latest_poster_path, latest.latest_note,
              page.following, page.follows_you
       FROM page
       LEFT JOIN LATERAL (SELECT COUNT(de.id)::int AS entries, AVG(de.neutral)::float AS neutral, AVG(de.happy)::float AS happy, AVG(de.sad)::float AS sad,
           AVG(de.angry)::float AS angry, AVG(de.fearful)::float AS fearful, AVG(de.disgusted)::float AS disgusted, AVG(de.surprised)::float AS surprised
         FROM diary_entries de WHERE de.user_id = page.id AND de.visibility = 'public' AND ${notRemoved}) stats ON TRUE
       LEFT JOIN LATERAL (SELECT de.movie_id AS latest_movie_id, de.note AS latest_note, m.title AS latest_title, m.poster_path AS latest_poster_path
         FROM diary_entries de JOIN movies m ON m.id = de.movie_id WHERE de.user_id = page.id AND de.visibility = 'public' AND ${notRemoved}
         ORDER BY de.watched_on DESC, de.created_at DESC LIMIT 1) latest ON TRUE
       ORDER BY page.closeness ASC NULLS LAST, page.following DESC, LOWER(page.username), page.id`,
    [viewerId, matchedPeople.map(person => person.id), query.limit ?? PEOPLE_PAGE, query.offset ?? 0, term, query.scope ?? 'all', matchingSharedFilms],
  );
  return result.rows.map(row => {
    const peer = byId.get(Number(row.id));
    return { ...row, shared_films: peer?.sharedFilms ?? null,
      shared_film_title: peer?.sharedFilmTitle ?? null, pattern_overlap: null };
  });
};

export const getPeople = async (req: AuthRequest, res: Response) => {
  try {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), offset: z.coerce.number().int().min(0).default(0),
      q: z.string().trim().max(200).optional(), scope: z.enum(['all', 'following', 'discover']).default('all') }).parse(req.query);
    const people = await loadPeople(req.user?.id || null, { ...query, limit: (query.limit ?? PEOPLE_PAGE) + 1 });
    const size = query.limit ?? PEOPLE_PAGE;
    res.json({ people: people.slice(0, size), nextOffset: people.length > size ? query.offset + size : null });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid people query' });
    failed(res, error).json({ error: 'People could not be loaded' });
  }
};

export const getPersonProfile = async (req: AuthRequest, res: Response) => {
  try {
    const username = z.string().trim().min(1).max(100).parse(req.params.username);
    const viewerId = req.user?.id || null;
    const { limit, offset } = pageQuerySchema.parse(req.query);
    const view = z.enum(['responses', 'films']).default('responses').parse(req.query.view);
    const includeConnections = z.enum(['true', 'false']).default('true').parse(req.query.includeConnections) === 'true';
    const person = await pool.query(
      `SELECT u.id, u.username, u.bio,
              COUNT(de.id)::int AS entries, COUNT(DISTINCT de.movie_id)::int AS films,
              (SELECT COUNT(*)::int FROM follows followers WHERE followers.followed_id = u.id AND ${visiblePerson('$2', 'followers.follower_id')}) AS followers,
              (SELECT COUNT(*)::int FROM follows following WHERE following.follower_id = u.id AND ${visiblePerson('$2', 'following.followed_id')}) AS following_count,
              AVG(de.neutral)::float AS neutral, AVG(de.happy)::float AS happy,
              AVG(de.sad)::float AS sad, AVG(de.angry)::float AS angry,
              AVG(de.fearful)::float AS fearful, AVG(de.disgusted)::float AS disgusted,
              AVG(de.surprised)::float AS surprised,
              NULL::text AS shared_film_title,
              CASE WHEN $2::int IS NULL THEN FALSE ELSE EXISTS(
                SELECT 1 FROM follows f WHERE f.follower_id = $2 AND f.followed_id = u.id
              ) END AS following,
              CASE WHEN $2::int IS NULL THEN FALSE ELSE EXISTS(
                SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.followed_id = $2
              ) END AS follows_you
       FROM users u
       LEFT JOIN diary_entries de ON de.user_id = u.id AND de.visibility = 'public' AND ${visibleResponse('$2')}
       WHERE LOWER(u.username) = LOWER($1) AND ${visiblePerson('$2', 'u.id')}
       GROUP BY u.id`,
      [username, viewerId],
    );
    if (!person.rowCount) return res.status(404).json({ error: 'Member not found' });

    const entries = await pool.query(
      `SELECT * FROM (SELECT ${view === 'films' ? 'DISTINCT ON (de.movie_id)' : ''} de.id, de.user_id, de.movie_id, de.watched_on, de.note, de.visibility, de.created_at, de.enjoyment, de.highlights,
              de.neutral::float, de.happy::float, de.sad::float, de.angry::float,
              de.fearful::float, de.disgusted::float, de.surprised::float,
              u.username, u.bio, m.title, m.poster_path, m.backdrop_path, m.release_date,
              em.asset_path AS expression_image_path,
              em.alt_text AS expression_image_alt,
              (SELECT COUNT(*)::int FROM entry_reactions er WHERE er.entry_id = de.id) AS like_count,
              CASE WHEN $2::int IS NULL THEN FALSE ELSE EXISTS(
                SELECT 1 FROM entry_reactions er WHERE er.entry_id = de.id AND er.user_id = $2
              ) END AS liked,
              (SELECT COUNT(*)::int FROM entry_comments ec WHERE ec.entry_id = de.id AND ${visibleComment('$2')}) AS comment_count,
              EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=de.user_id) AS following
       FROM diary_entries de
       JOIN users u ON u.id = de.user_id
       JOIN movies m ON m.id = de.movie_id
       LEFT JOIN entry_media em ON em.entry_id = de.id AND em.kind = 'expression_photo'
       WHERE de.visibility = 'public' AND u.id = $1 AND ${visibleResponse('$2')}
       ORDER BY ${view === 'films' ? 'de.movie_id,' : ''} de.watched_on DESC, de.created_at DESC, de.id DESC) response_page
       ORDER BY watched_on DESC, created_at DESC, id DESC LIMIT $3 OFFSET $4`,
      [person.rows[0].id, viewerId, limit === undefined ? null : limit + 1, offset],
    );

    const followers = includeConnections ? await pool.query(
      `SELECT u.id, u.username, u.bio,
       EXISTS(SELECT 1 FROM follows own WHERE own.follower_id = $2 AND own.followed_id = u.id) AS following
       FROM follows f
       JOIN users u ON u.id = f.follower_id
       WHERE f.followed_id = $1 AND ${visiblePerson('$2', 'u.id')}
       ORDER BY LOWER(u.username), u.id LIMIT $3`,
      [person.rows[0].id, viewerId, limit ?? null],
    ) : { rows: [] };
    const following = includeConnections ? await pool.query(
      `SELECT u.id, u.username, u.bio,
       EXISTS(SELECT 1 FROM follows own WHERE own.follower_id = $2 AND own.followed_id = u.id) AS following
       FROM follows f
       JOIN users u ON u.id = f.followed_id
       WHERE f.follower_id = $1 AND ${visiblePerson('$2', 'u.id')}
       ORDER BY LOWER(u.username), u.id LIMIT $3`,
      [person.rows[0].id, viewerId, limit ?? null],
    ) : { rows: [] };

    person.rows[0].shared_film_title = (await sharedWith(viewerId)).find(p => p.id === Number(person.rows[0].id))?.sharedFilmTitle ?? null;
    res.json({ person: person.rows[0], entries: pageRows(entries.rows, limit), nextOffset: nextOffset(entries.rows, limit, offset), followers: followers.rows, following: following.rows });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid member name' });
    failed(res, error).json({ error: 'Member profile could not be loaded' });
  }
};

// Everything that can appear in a person's activity. $1 is the person, $4 includes responses from people
// they follow, $5 includes recommendations. Kept in one place so the list and the count of what is new agree.
const activityUnion = `
         SELECT 'like'::text AS kind, er.created_at,
                actor.id AS actor_id, actor.username,
                de.id AS entry_id, m.id AS movie_id, m.title, m.poster_path,
                de.note, NULL::text AS comment_body, NULL::bigint AS suggestion_id,
                'like:' || er.entry_id || ':' || er.user_id AS event_id
         FROM entry_reactions er
         JOIN users actor ON actor.id = er.user_id
         JOIN diary_entries de ON de.id = er.entry_id
         JOIN movies m ON m.id = de.movie_id
         WHERE de.user_id = $1 AND actor.id <> $1 AND de.visibility = 'public'

         UNION ALL

         SELECT 'comment'::text AS kind, ec.created_at,
                actor.id AS actor_id, actor.username,
                de.id AS entry_id, m.id AS movie_id, m.title, m.poster_path,
                de.note, ec.body AS comment_body, NULL::bigint AS suggestion_id, 'comment:' || ec.id AS event_id
         FROM entry_comments ec
         JOIN users actor ON actor.id = ec.user_id
         JOIN diary_entries de ON de.id = ec.entry_id
         JOIN movies m ON m.id = de.movie_id
         WHERE de.user_id = $1 AND actor.id <> $1 AND de.visibility = 'public' AND ${visibleComment('$1')}

         UNION ALL

         SELECT 'follow'::text AS kind, f.created_at,
                actor.id AS actor_id, actor.username,
                NULL::bigint AS entry_id, NULL::integer AS movie_id,
                NULL::varchar AS title, NULL::varchar AS poster_path,
                NULL::text AS note, NULL::text AS comment_body, NULL::bigint AS suggestion_id,
                'follow:' || f.follower_id || ':' || f.followed_id AS event_id
         FROM follows f
         JOIN users actor ON actor.id = f.follower_id
         WHERE f.followed_id = $1

         UNION ALL

         SELECT 'response'::text AS kind, de.created_at,
                actor.id AS actor_id, actor.username,
                de.id AS entry_id, m.id AS movie_id, m.title, m.poster_path,
                de.note, NULL::text AS comment_body, NULL::bigint AS suggestion_id, 'response:' || de.id AS event_id
         FROM follows f
         JOIN diary_entries de ON de.user_id = f.followed_id
         JOIN users actor ON actor.id = de.user_id
         JOIN movies m ON m.id = de.movie_id
         WHERE f.follower_id = $1 AND $4::boolean AND de.visibility = 'public' AND ${visibleResponse('$1')}

         UNION ALL

         SELECT 'suggestion'::text, s.created_at, actor.id, actor.username,
                NULL::bigint, m.id, m.title, m.poster_path, NULL::text, s.reason::text, s.id, 'suggestion:' || s.id
         FROM film_suggestions s JOIN users actor ON actor.id=s.sender_id JOIN movies m ON m.id=s.movie_id
         WHERE $5::boolean AND s.recipient_id=$1 AND s.origin='sent'

         UNION ALL

         SELECT 'suggestion_reply'::text, r.updated_at, actor.id, actor.username,
                NULL::bigint, m.id, m.title, m.poster_path, NULL::text,
                CASE WHEN r.contains_spoilers THEN NULL::text ELSE r.note::text END, s.id, 'suggestion_reply:' || s.id
         FROM suggestion_replies r JOIN film_suggestions s ON s.id=r.suggestion_id
         JOIN users actor ON actor.id=s.recipient_id JOIN movies m ON m.id=s.movie_id
         WHERE $5::boolean AND s.sender_id=$1

         UNION ALL

         SELECT 'suggestion_message'::text, sm.created_at, actor.id, actor.username,
                NULL::bigint, m.id, m.title, m.poster_path, NULL::text,
                CASE WHEN sm.contains_spoilers THEN NULL::text ELSE sm.body::text END, s.id, 'suggestion_message:' || sm.id
         FROM suggestion_messages sm JOIN film_suggestions s ON s.id=sm.suggestion_id
         JOIN users actor ON actor.id=sm.user_id JOIN movies m ON m.id=s.movie_id
         WHERE $5::boolean AND sm.user_id <> $1 AND (s.sender_id=$1 OR s.recipient_id=$1)
           AND (s.origin='sent' OR s.shared_at IS NOT NULL)
`;
const activityVisible = `${visiblePerson('$1', 'actor_id')}
       AND NOT EXISTS (SELECT 1 FROM moderation_actions ma WHERE ma.target_kind = 'response' AND ma.target_id = activity.entry_id)`;

/** When the person last looked, and how much addressed to them is newer. Responses from people they follow are counted apart. */
export const activitySeen = async (viewerId: number) => {
  const result = await pool.query(`SELECT u.activity_seen_at AS seen_at,
      COUNT(*) FILTER (WHERE activity.kind <> 'response')::int AS unseen,
      COUNT(*) FILTER (WHERE activity.kind = 'response')::int AS unseen_responses
    FROM users u LEFT JOIN (SELECT * FROM (${activityUnion}) activity WHERE ${activityVisible}) activity
      ON activity.created_at > COALESCE(u.activity_seen_at, u.created_at)
    -- $2 and $3 are the list's paging and are not used here; they are named so the shared text keeps its numbering.
    WHERE u.id = $1 AND $2::int IS NULL AND $3::int IS NULL GROUP BY u.id`, [viewerId, null, null, true, true]);
  const row = result.rows[0];
  return { seenAt: row?.seen_at ?? null, unseen: Number(row?.unseen ?? 0), unseenResponses: Number(row?.unseen_responses ?? 0) };
};

export const markActivitySeen = async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  try {
    await pool.query('UPDATE users SET activity_seen_at = CURRENT_TIMESTAMP WHERE id = $1', [req.user.id]);
    res.json(await activitySeen(req.user.id));
  } catch (error) { failed(res, error).json({ error: 'Activity could not be updated' }); }
};

export const getActivity = async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  try {
    const limit = z.coerce.number().int().min(1).max(80).default(40).parse(req.query.limit);
    const offset = z.coerce.number().int().min(0).default(0).parse(req.query.offset);
    const includeResponses = z.enum(['true', 'false']).default('false').parse(req.query.includeResponses) === 'true';
    const includeSuggestions = z.enum(['true', 'false']).default('false').parse(req.query.includeSuggestions) === 'true';
    const kind = z.enum(['all', 'like', 'comment', 'follow', 'response', 'recommendations', 'suggestion', 'suggestion_reply', 'suggestion_message']).default('all').parse(req.query.kind);
    const result = await pool.query(
      `SELECT * FROM (${activityUnion}
       ) activity
       WHERE ${activityVisible}
       AND ($6 = 'all' OR kind = $6 OR ($6 = 'recommendations' AND kind IN ('suggestion', 'suggestion_reply', 'suggestion_message')))
       ORDER BY created_at DESC, kind, actor_id, entry_id, suggestion_id, event_id
       LIMIT $2 OFFSET $3`,
      [req.user.id, limit + 1, offset, includeResponses, includeSuggestions, kind],
    );
    const seen = await activitySeen(req.user.id);
    res.json({ activity: result.rows.slice(0, limit), nextOffset: result.rows.length > limit ? offset + limit : null, ...seen });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid activity query' });
    failed(res, error).json({ error: 'Activity could not be loaded' });
  }
};

export const loadCommunityPulse = async (viewerId: number | null = null) => {
  const result = await pool.query(
      `WITH recent AS (
         SELECT de.id, de.user_id, de.movie_id, de.note, de.created_at,
                u.username, m.title, m.overview, m.release_date,
                m.poster_path, m.backdrop_path,
                ROW_NUMBER() OVER (PARTITION BY de.movie_id ORDER BY de.created_at DESC) AS recency
         FROM diary_entries de
         JOIN users u ON u.id = de.user_id
         JOIN movies m ON m.id = de.movie_id
         WHERE de.visibility = 'public' AND ${visibleResponse('$1')}
       )
       SELECT movie_id, title, overview, release_date, poster_path, backdrop_path,
              COUNT(*)::int AS response_count,
              COUNT(DISTINCT user_id)::int AS people_count,
              MAX(created_at) AS latest_at,
              (ARRAY_AGG(username ORDER BY created_at DESC))[1] AS latest_username,
              (ARRAY_AGG(note ORDER BY created_at DESC) FILTER (WHERE note <> ''))[1] AS latest_note
       FROM recent
       GROUP BY movie_id, title, overview, release_date, poster_path, backdrop_path
       ORDER BY MAX(created_at) DESC, COUNT(DISTINCT user_id) DESC
       LIMIT 14`, [viewerId],
  );
  return result.rows;
};

export const getCommunityPulse = async (_req: AuthRequest, res: Response) => {
  try {
    res.json({ films: await loadCommunityPulse(_req.user?.id || null) });
  } catch (error) {
    failed(res, error).json({ error: 'Community films could not be loaded' });
  }
};

export const followPerson = async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  try {
    const personId = z.coerce.number().int().positive().parse(req.params.personId);
    if (personId === req.user.id) return res.status(400).json({ error: 'You cannot follow yourself' });
    if (await overLimit('follows', req.user.id)) { res.setHeader('Retry-After', '600'); return res.status(429).json({ error: 'That is a lot of follows at once. Try again in a few minutes.' }); }
    const exists = await pool.query(`SELECT 1 FROM users u WHERE u.id = $1 AND ${visiblePerson('$2', 'u.id')}`, [personId, req.user.id]);
    if (!exists.rowCount) return res.status(404).json({ error: 'Person not found' });
    const added = await pool.query('INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING followed_id', [req.user.id, personId]);
    if (added.rowCount) {
      // A film both have written about in public says more than "follows you" alone.
      const shared = await pool.query(`SELECT m.title FROM diary_entries mine JOIN diary_entries theirs ON theirs.movie_id = mine.movie_id AND theirs.user_id = $2 AND theirs.visibility = 'public'
        JOIN movies m ON m.id = mine.movie_id WHERE mine.user_id = $1 AND mine.visibility = 'public' ORDER BY theirs.created_at DESC LIMIT 1`, [req.user.id, personId]);
      await notify(pool, { userId: personId, kind: 'follow', actorId: req.user.id, key: `follow:${req.user.id}`, data: shared.rows[0] ? { shared: shared.rows[0].title } : {} });
    }
    res.status(201).json({ following: true });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid person ID' });
    failed(res, error).json({ error: 'Follow could not be saved' });
  }
};

export const unfollowPerson = async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  try {
    const personId = z.coerce.number().int().positive().parse(req.params.personId);
    await pool.query('DELETE FROM follows WHERE follower_id = $1 AND followed_id = $2', [req.user.id, personId]);
    await retract(pool, personId, `follow:${req.user.id}`);
    res.status(204).send();
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid person ID' });
    failed(res, error).json({ error: 'Follow could not be removed' });
  }
};

export const likeEntry = async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  try {
    const entryId = z.coerce.number().int().positive().parse(req.params.entryId);
    const entry = await pool.query(`SELECT de.user_id FROM diary_entries de WHERE de.id = $1 AND de.visibility = 'public' AND ${visibleResponse('$2')}`, [entryId, req.user?.id || null]);
    if (!entry.rowCount) return res.status(404).json({ error: 'Entry not found' });
    const added = await pool.query('INSERT INTO entry_reactions (user_id, entry_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING entry_id', [req.user.id, entryId]);
    if (added.rowCount) await notify(pool, { userId: Number(entry.rows[0].user_id), kind: 'like', actorId: req.user.id, entryId, key: `like:${entryId}`, again: 'count' });
    res.status(201).json({ liked: true });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid entry ID' });
    failed(res, error).json({ error: 'Like could not be saved' });
  }
};

export const removeLike = async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  try {
    const entryId = z.coerce.number().int().positive().parse(req.params.entryId);
    const removed = await pool.query(`DELETE FROM entry_reactions er USING diary_entries de WHERE er.user_id = $1 AND er.entry_id = $2 AND de.id = er.entry_id RETURNING de.user_id`, [req.user.id, entryId]);
    const owner = removed.rowCount ? Number(removed.rows[0].user_id) : null;
    if (owner && owner !== req.user.id) {
      await retract(pool, owner, `like:${entryId}`, 'count');
      // If others still like it, the notification names the most recent of them, not the person who left.
      await pool.query(`UPDATE notifications SET actor_id = (SELECT er.user_id FROM entry_reactions er WHERE er.entry_id = $2 AND er.user_id <> $1 ORDER BY er.created_at DESC LIMIT 1)
        WHERE user_id = $1 AND dedupe_key = $3 AND actor_id = $4`, [owner, entryId, `like:${entryId}`, req.user.id]);
    }
    res.status(204).send();
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid entry ID' });
    failed(res, error).json({ error: 'Like could not be removed' });
  }
};

export const getEntryComments = async (req: AuthRequest, res: Response) => {
  try {
    const entryId = z.coerce.number().int().positive().parse(req.params.entryId);
    const viewerId = req.user?.id || null;
    const { limit, offset } = pageQuerySchema.parse(req.query);
    const entry = await pool.query(`SELECT de.user_id FROM diary_entries de WHERE de.id = $1 AND de.visibility = 'public' AND ${visibleResponse('$2')}`, [entryId, req.user?.id || null]);
    if (!entry.rowCount) return res.status(404).json({ error: 'Response not found' });
    const comments = await pool.query(
      `SELECT ec.id, ec.entry_id, ec.user_id, ec.body, ec.created_at,
              u.username, ($2::int IS NOT NULL AND ec.user_id = $2) AS own
       FROM entry_comments ec
       JOIN users u ON u.id = ec.user_id
       WHERE ec.entry_id = $1 AND ${visibleComment('$2')}
       ORDER BY ec.created_at ASC, ec.id ASC LIMIT $3 OFFSET $4`,
      [entryId, viewerId, limit === undefined ? null : limit + 1, offset],
    );
    const count = await pool.query(`SELECT COUNT(*)::int AS total FROM entry_comments ec WHERE ec.entry_id=$1 AND ${visibleComment('$2')}`, [entryId, viewerId]);
    res.json({ comments: pageRows(comments.rows, limit), nextOffset: nextOffset(comments.rows, limit, offset), total: count.rows[0].total });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid response ID' });
    failed(res, error).json({ error: 'Comments could not be loaded' });
  }
};

export const addEntryComment = async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  try {
    const entryId = z.coerce.number().int().positive().parse(req.params.entryId);
    const { body } = commentBodySchema.parse(req.body);
    if (objectionable(body)) return res.status(400).json({ error: REFUSED });
    const entry = await pool.query(`SELECT de.user_id FROM diary_entries de WHERE de.id = $1 AND de.visibility = 'public' AND ${visibleResponse('$2')}`, [entryId, req.user?.id || null]);
    if (!entry.rowCount) return res.status(404).json({ error: 'Response not found' });
    const created = await pool.query(
      `WITH inserted AS (
         INSERT INTO entry_comments (user_id, entry_id, body)
         VALUES ($1, $2, $3)
         RETURNING id, user_id, entry_id, body, created_at
       )
       SELECT inserted.*, u.username, TRUE AS own
       FROM inserted JOIN users u ON u.id = inserted.user_id`,
      [req.user.id, entryId, body],
    );
    await notify(pool, { userId: Number(entry.rows[0].user_id), kind: 'comment', actorId: req.user.id, entryId, key: `comment:${entryId}`, again: 'fresh' });
    res.status(201).json({ comment: created.rows[0] });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Write a comment between 1 and 1000 characters' });
    failed(res, error).json({ error: 'Comment could not be added' });
  }
};

export const deleteEntryComment = async (req: AuthRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  try {
    const commentId = z.coerce.number().int().positive().parse(req.params.commentId);
    const deleted = await pool.query(`DELETE FROM entry_comments ec USING diary_entries de WHERE ec.id = $1 AND ec.user_id = $2 AND de.id = ec.entry_id
      RETURNING ec.entry_id, de.user_id AS owner_id`, [commentId, req.user.id]);
    if (!deleted.rowCount) return res.status(404).json({ error: 'Comment not found' });
    const entryId = Number(deleted.rows[0].entry_id), owner = Number(deleted.rows[0].owner_id);
    if (owner !== req.user.id) {
      await retract(pool, owner, `comment:${entryId}`, 'count');
      await pool.query(`UPDATE notifications n SET actor_id = latest.user_id FROM (SELECT ec.user_id FROM entry_comments ec WHERE ec.entry_id = $2 AND ec.user_id <> $1 ORDER BY ec.id DESC LIMIT 1) latest
        WHERE n.user_id = $1 AND n.dedupe_key = $3 AND n.actor_id = $4 AND NOT EXISTS (SELECT 1 FROM entry_comments mine WHERE mine.entry_id = $2 AND mine.user_id = $4)`,
      [owner, entryId, `comment:${entryId}`, req.user.id]);
      // Nobody else has commented and this person's comments are gone: nothing is left to tell.
      await pool.query(`DELETE FROM notifications n WHERE n.user_id = $1 AND n.dedupe_key = $2 AND n.actor_id = $3
        AND NOT EXISTS (SELECT 1 FROM entry_comments ec WHERE ec.entry_id = $4 AND ec.user_id = $3)`, [owner, `comment:${entryId}`, req.user.id, entryId]);
    }
    res.status(204).send();
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid comment ID' });
    failed(res, error).json({ error: 'Comment could not be removed' });
  }
};

// Exact activity links must resolve a response, not silently land on a profile.
export const getResponse = async (req: AuthRequest, res: Response) => {
  try {
    const id = z.coerce.number().int().positive().parse(req.params.entryId);
    const result = await pool.query(`SELECT de.id, de.user_id, de.movie_id, de.watched_on, de.note, de.visibility, de.created_at, de.enjoyment, de.highlights,
      de.neutral::float, de.happy::float, de.sad::float, de.angry::float,
      de.fearful::float, de.disgusted::float, de.surprised::float,
      u.username, u.bio, m.title, m.poster_path, m.backdrop_path, m.release_date,
      em.asset_path AS expression_image_path, em.alt_text AS expression_image_alt,
      (SELECT COUNT(*)::int FROM entry_reactions er WHERE er.entry_id = de.id) AS like_count,
      EXISTS(SELECT 1 FROM entry_reactions er WHERE er.entry_id = de.id AND er.user_id = $2) AS liked,
      EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=de.user_id) AS following,
      (SELECT COUNT(*)::int FROM entry_comments ec WHERE ec.entry_id = de.id AND ${visibleComment('$2')}) AS comment_count
      FROM diary_entries de JOIN users u ON u.id = de.user_id JOIN movies m ON m.id = de.movie_id
      LEFT JOIN entry_media em ON em.entry_id = de.id AND em.kind = 'expression_photo'
      WHERE de.id = $1 AND (de.visibility = 'public' OR de.user_id = $2) AND ${visibleResponse('$2')}`, [id, req.user?.id || null]);
    if (!result.rowCount) return res.status(404).json({ error: 'This response is no longer available.' });
    res.json({ entry: result.rows[0] });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid response ID' });
    failed(res, error).json({ error: 'Response could not be loaded' });
  }
};


export const getPersonConnections = async (req: AuthRequest, res: Response) => {
  try {
    const username = z.string().trim().min(1).max(100).parse(req.params.username);
    const viewer = req.user?.id || null;
    const { limit = 30, offset } = pageQuerySchema.parse(req.query);
    const kind = z.enum(['followers', 'following']).parse(req.query.kind);
    const person = await pool.query(`SELECT u.id FROM users u WHERE LOWER(u.username)=LOWER($1) AND ${visiblePerson('$2', 'u.id')}`, [username, viewer]);
    if (!person.rowCount) return res.status(404).json({ error: 'Member not found' });
    const people = await pool.query(`SELECT u.id,u.username,u.bio,
      EXISTS(SELECT 1 FROM follows own WHERE own.follower_id=$2 AND own.followed_id=u.id) AS following
      FROM follows f JOIN users u ON u.id=f.${kind === 'followers' ? 'follower_id' : 'followed_id'}
      WHERE f.${kind === 'followers' ? 'followed_id' : 'follower_id'}=$1 AND ${visiblePerson('$2', 'u.id')}
      ORDER BY LOWER(u.username),u.id LIMIT $3 OFFSET $4`, [person.rows[0].id, viewer, limit + 1, offset]);
    res.json({ people: pageRows(people.rows, limit), nextOffset: nextOffset(people.rows, limit, offset) });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid connection query' });
    failed(res, error).json({ error: 'Connections could not be loaded' });
  }
};
