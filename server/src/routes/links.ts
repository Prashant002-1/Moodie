/**
 * A recommendation as a link.
 *
 * Someone who is not on Moodie yet cannot be sent a film, and "the invitation is the product"
 * (docs/IDENTITY.md): the first thing a newcomer should see is a film a friend chose for them and why.
 * A link carries exactly that and nothing else: the sender's name, the film, their words. It is read
 * without an account. Joining through it makes it an ordinary recommendation, so the reply has a place.
 *
 * What a link never does: show anything else of the sender's, say who opened it, or stay open for ever.
 */
import { randomBytes } from 'crypto';
import express, { Request, Response } from 'express';
import { z } from 'zod';
import pool from '../config/database';
import { AuthRequest, authenticateToken, optionalAuthentication } from '../middleware/auth';
import { failed } from '../middleware/requests';
import { notify } from '../notifications/center';
import { queueEmail } from '../notifications/outbox';
import { visiblePerson } from '../services/communitySafety';
import { ensureMovie } from '../services/movieCacheService';
import { countAgainst, overLimit } from '../services/rateLimit';
import { objectionable, REFUSED } from '../services/screening';
import { hashToken } from '../services/sessionService';
import { loadSuggestion } from '../services/suggestionService';

export const linkRules = {
  /** How long a link opens. */
  days: 60,
  /** Links one person can have open at once. */
  open: 30,
  /** People who can keep the film through one link. A link is for a friend or a few, not for broadcasting. */
  accepts: 25,
  /** Reads of links from one address. A link cannot be guessed; this only stops someone trying. */
  reads: { most: 120, seconds: 300 },
};
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{22,64}$/);
const idSchema = z.coerce.number().int().positive();
const router = express.Router();

class LinkError extends Error { constructor(public status: number, message: string) { super(message); } }
const handle = (fn: (req: AuthRequest, res: Response) => Promise<unknown>) => async (req: AuthRequest, res: Response) => {
  try { await fn(req, res); }
  catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors.some(issue => issue.message === REFUSED) ? REFUSED : 'Check the film and your reason.' });
    if (error instanceof LinkError) return res.status(error.status).json({ error: error.message });
    failed(res, error).json({ error: 'That could not be done. Try again.' });
  }
};
const GONE = 'This link no longer opens anything. Ask whoever sent it for a new one.';

interface LinkRow { id: number; sender_id: number; sender: string; movie_id: number; reason: string; created_at: string; expires_at: string; revoked_at: string | null; opened: number; accepted: number;
  title: string; release_date: string | null; poster_path: string | null; backdrop_path: string | null; runtime: number | null; overview: string | null }
const columns = `l.id, l.sender_id, u.username AS sender, l.movie_id, l.reason, l.created_at, l.expires_at, l.revoked_at, l.opened, l.accepted,
  m.title, m.release_date::text, m.poster_path, m.backdrop_path, m.runtime, m.overview`;
const film = (row: LinkRow) => ({ id: Number(row.movie_id), title: row.title, release_date: row.release_date ? String(row.release_date).slice(0, 10) : null, poster_path: row.poster_path,
  backdrop_path: row.backdrop_path, runtime: row.runtime == null ? null : Number(row.runtime), overview: row.overview ?? '' });

/** The link behind an address, while it still opens: not taken back, not expired, and its sender not removed by moderation. */
export async function openLink(token: string): Promise<LinkRow | null> {
  const result = await pool.query<LinkRow>(`SELECT ${columns} FROM recommendation_links l JOIN users u ON u.id = l.sender_id JOIN movies m ON m.id = l.movie_id
    WHERE l.token_hash = $1 AND l.revoked_at IS NULL AND l.expires_at > CURRENT_TIMESTAMP
      AND NOT EXISTS (SELECT 1 FROM moderation_actions ma WHERE ma.target_kind = 'person' AND ma.target_id = l.sender_id)`, [hashToken(token)]);
  return result.rows[0] ?? null;
}

// Make a link. The address is in this answer and nowhere else afterwards.
router.post('/', authenticateToken, handle(async (req, res) => {
  const user = req.user!.id;
  const body = z.object({ movieId: idSchema, reason: z.string().trim().min(1).max(1000).refine(value => !objectionable(value), REFUSED) }).strict().parse(req.body);
  if (await overLimit('sends', user)) { res.setHeader('Retry-After', '600'); return res.status(429).json({ error: 'That is a lot of recommendations at once. Try again in a few minutes.' }); }
  await ensureMovie(body.movieId).catch(() => { throw new LinkError(404, 'Film not found.'); });
  const open = await pool.query('SELECT COUNT(*)::int AS n FROM recommendation_links WHERE sender_id = $1 AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP', [user]);
  if (open.rows[0].n >= linkRules.open) throw new LinkError(409, 'You have a lot of links open. Take one back before making another.');
  const token = randomBytes(18).toString('base64url');
  const made = await pool.query(`INSERT INTO recommendation_links(token_hash, sender_id, movie_id, reason, expires_at)
    VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP + ($5::int * INTERVAL '1 day')) RETURNING id`, [hashToken(token), user, body.movieId, body.reason, linkRules.days]);
  const row = (await pool.query<LinkRow>(`SELECT ${columns} FROM recommendation_links l JOIN users u ON u.id = l.sender_id JOIN movies m ON m.id = l.movie_id WHERE l.id = $1`, [made.rows[0].id])).rows[0];
  res.status(201).json({ link: { id: Number(row.id), token, path: `/r/${token}`, film: film(row), reason: row.reason, created_at: row.created_at, expires_at: row.expires_at } });
}));

// The sender's own links: what each is for and what came of it. Not the address, which is not kept.
router.get('/', authenticateToken, handle(async (req, res) => {
  const rows = (await pool.query<LinkRow>(`SELECT ${columns} FROM recommendation_links l JOIN users u ON u.id = l.sender_id JOIN movies m ON m.id = l.movie_id
    WHERE l.sender_id = $1 ORDER BY l.created_at DESC, l.id DESC LIMIT 60`, [req.user!.id])).rows;
  res.json({ links: rows.map(row => ({ id: Number(row.id), film: film(row), reason: row.reason, created_at: row.created_at, expires_at: row.expires_at,
    state: row.revoked_at ? 'taken_back' : new Date(row.expires_at).getTime() <= Date.now() ? 'expired' : 'open', opened: Number(row.opened), accepted: Number(row.accepted) })) });
}));

// Take a link back. It opens nothing from now on; films already kept through it stay kept.
router.delete('/:id', authenticateToken, handle(async (req, res) => {
  const done = await pool.query('UPDATE recommendation_links SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP) WHERE id = $1 AND sender_id = $2 RETURNING id', [idSchema.parse(req.params.id), req.user!.id]);
  if (!done.rowCount) throw new LinkError(404, 'Link not found.');
  res.status(204).end();
}));

const addressOf = (req: Request) => req.ip || req.socket.remoteAddress || 'unknown';
// Read a link. No account is needed. Nothing is recorded about who read it.
router.get('/open/:token', optionalAuthentication, handle(async (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (await countAgainst(`link:${addressOf(req)}`, linkRules.reads.seconds) > linkRules.reads.most) { res.setHeader('Retry-After', String(linkRules.reads.seconds)); return res.status(429).json({ error: 'Too many links opened. Try again in a few minutes.' }); }
  const token = tokenSchema.safeParse(req.params.token);
  const row = token.success ? await openLink(token.data) : null;
  if (!row) throw new LinkError(404, GONE);
  const viewer = req.user?.id;
  // Someone the sender blocked, or who blocked them, is shown nothing.
  if (viewer && viewer !== Number(row.sender_id)) {
    const visible = await pool.query(`SELECT 1 FROM users u WHERE u.id = $2 AND ${visiblePerson('$1', 'u.id')}`, [viewer, row.sender_id]);
    if (!visible.rowCount) throw new LinkError(404, GONE);
  }
  const kept = viewer && viewer !== Number(row.sender_id)
    ? (await pool.query(`SELECT id FROM film_suggestions WHERE sender_id = $1 AND recipient_id = $2 AND movie_id = $3 AND origin = 'sent'`, [row.sender_id, viewer, row.movie_id])).rows[0] : undefined;
  if (!viewer) await pool.query('UPDATE recommendation_links SET opened = opened + 1 WHERE id = $1', [row.id]);
  res.json({ sender: { username: row.sender }, film: film(row), reason: row.reason, created_at: row.created_at,
    yours: viewer === Number(row.sender_id), suggestion_id: kept ? Number(kept.id) : null });
}));

// Keep the film: the person now follows the sender (which is what lets a film be sent to them), and the
// recommendation is theirs like any other, with the sender's words and a place to reply.
router.post('/open/:token/accept', authenticateToken, handle(async (req, res) => {
  const user = req.user!.id;
  const token = tokenSchema.safeParse(req.params.token);
  const row = token.success ? await openLink(token.data) : null;
  if (!row) throw new LinkError(404, GONE);
  const sender = Number(row.sender_id), movie = Number(row.movie_id);
  if (sender === user) throw new LinkError(400, 'This is your own link.');
  const id = await pool.transaction(async client => {
    const visible = await client.query(`SELECT 1 FROM users u WHERE u.id = $2 AND ${visiblePerson('$1', 'u.id')}`, [user, sender]);
    if (!visible.rowCount) throw new LinkError(404, GONE);
    const existing = (await client.query(`SELECT id FROM film_suggestions WHERE sender_id = $1 AND recipient_id = $2 AND movie_id = $3 AND origin = 'sent'`, [sender, user, movie])).rows[0];
    if (existing) return Number(existing.id);
    // Counted and capped in one statement, so two people arriving at once cannot both take the last place.
    const place = await client.query('UPDATE recommendation_links SET accepted = accepted + 1 WHERE id = $1 AND accepted < $2 RETURNING id', [row.id, linkRules.accepts]);
    if (!place.rowCount) throw new LinkError(409, 'This link has been used by as many people as it allows. Ask whoever sent it for a new one.');
    const followed = await client.query('INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING followed_id', [user, sender]);
    if (followed.rowCount) await notify(client, { userId: sender, kind: 'follow', actorId: user, key: `follow:${user}`, data: { link: row.title } });
    const made = await client.query(`INSERT INTO film_suggestions(sender_id, recipient_id, movie_id, origin, reason) VALUES ($1, $2, $3, 'sent', $4)
      ON CONFLICT(sender_id, recipient_id, movie_id, origin) DO NOTHING RETURNING id`, [sender, user, movie, row.reason]);
    const suggestion = Number((made.rows[0] ?? (await client.query(`SELECT id FROM film_suggestions WHERE sender_id = $1 AND recipient_id = $2 AND movie_id = $3 AND origin = 'sent'`, [sender, user, movie])).rows[0]).id);
    if (made.rows[0]) {
      await queueEmail(client, 'recommendation', suggestion);
      await notify(client, { userId: user, kind: 'recommendation', actorId: sender, suggestionId: suggestion, movieId: movie, key: `recommendation:${suggestion}` });
    }
    return suggestion;
  });
  res.status(201).json({ suggestion: await loadSuggestion(user, id) });
}));

const escape = (text: string) => text.replace(/[&<>"']/g, mark => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[mark]!));
const clip = (text: string, length: number) => { const flat = text.replace(/\s+/g, ' ').trim(); return flat.length > length ? `${flat.slice(0, length - 1).trimEnd()}…` : flat; };
/**
 * The app's page with a link's film and sender written into its head, so a messaging app that is handed
 * the link can draw a preview: "hiro recommends Past Lives", their words, the poster. Search engines are
 * told to keep out. With no link (taken back, expired, mistyped) the page is returned as it is.
 */
export function withPreview(page: string, link: { sender: string; title: string; reason: string; poster_path: string | null } | null) {
  const robots = '<meta name="robots" content="noindex, nofollow" />';
  if (!link) return page.replace('</head>', `    ${robots}\n  </head>`);
  const title = escape(`${link.sender} recommends ${link.title}`), words = escape(clip(link.reason, 200));
  // Only a plain TMDB artwork path is ever written into the page.
  const image = link.poster_path && /^\/[A-Za-z0-9_-]+\.(jpg|png)$/.test(link.poster_path) ? `https://image.tmdb.org/t/p/w500${link.poster_path}` : null;
  const tags = [robots, `<meta property="og:type" content="website" />`, `<meta property="og:site_name" content="Moodie" />`, `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${words}" />`, `<meta name="twitter:card" content="summary" />`, ...(image ? [`<meta property="og:image" content="${image}" />`] : [])];
  return page.replace(/<title>[^<]*<\/title>/, `<title>${title} · Moodie</title>`).replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${words}" />`)
    .replace('</head>', `    ${tags.join('\n    ')}\n  </head>`);
}

export default router;
