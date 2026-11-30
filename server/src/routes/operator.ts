/**
 * The operator console: what the one person running Moodie needs in order to look after it while it is running.
 *
 * Off unless OPERATOR_TOKEN is set to at least 32 characters; then every route needs that token. Without it the
 * routes answer as if they did not exist. Everything that changes something is written to `operator_log`.
 * Use it through `ops` (server/src/scripts/ops.ts). See docs/RUNBOOK.md.
 */
import { createHash, timingSafeEqual } from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import pool from '../config/database';
import { totalsFor } from '../analytics/metrics';
import { jobs, latestRuns, runJob } from '../jobs/runner';
import { openReports, resolveReport, restore, restrict } from '../services/moderation';
import { countAgainst } from '../services/rateLimit';
import { minimumAge, TERMS_VERSION } from '../services/requirements';
import { hashPassword, makeRecoveryCode } from '../services/sessionService';

const router = express.Router();
const digest = (text: string) => createHash('sha256').update(text).digest();
const configured = () => (process.env.OPERATOR_TOKEN ?? '').length >= 32;

router.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!configured()) return res.status(404).json({ error: 'API route not found' });
    const given = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? '';
    if (given && timingSafeEqual(digest(given), digest(process.env.OPERATOR_TOKEN!))) return next();
    // Only wrong guesses are counted, so the operator is never locked out by their own use.
    const address = req.ip || req.socket.remoteAddress || 'unknown';
    if (await countAgainst(`operator:${address}`, 900) > 10) { res.setHeader('Retry-After', '900'); return res.status(429).json({ error: 'Too many attempts.' }); }
    res.status(401).json({ error: 'Operator token required.' });
  } catch (error) { next(error); }
});

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try { await fn(req, res); }
  catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors[0]?.message ?? 'Invalid request' });
    next(error);
  }
};
const record = (action: string, kind: string | null, id: number | null, detail: Record<string, unknown> = {}) =>
  pool.query('INSERT INTO operator_log(action, target_kind, target_id, detail) VALUES ($1, $2, $3, $4::jsonb)', [action, kind, id, JSON.stringify(detail)]);
const reason = z.string().trim().min(5, 'Give a reason of at least five characters.').max(1000);
const idOf = (value: unknown) => z.coerce.number().int().positive().parse(value);
const one = async (sql: string, params: unknown[] = []) => Number((await pool.query(sql, params as any[])).rows[0]?.n ?? 0);

/** The state of things on one screen: is anything waiting for the operator, and is the server doing its work. */
router.get('/overview', wrap(async (_req, res) => {
  const [accounts, joinedToday, joinedWeek, activeToday, activeWeek, reports, oldestReport, feedback, restricted, removed, phones, waitingPushes] = await Promise.all([
    one('SELECT COUNT(*)::int AS n FROM users'),
    one("SELECT COUNT(*)::int AS n FROM users WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '1 day'"),
    one("SELECT COUNT(*)::int AS n FROM users WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '7 days'"),
    one("SELECT COUNT(DISTINCT user_id)::int AS n FROM active_days WHERE day = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date"),
    one("SELECT COUNT(DISTINCT user_id)::int AS n FROM active_days WHERE day > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date - 7"),
    one("SELECT COUNT(*)::int AS n FROM moderation_reports WHERE status = 'open'"),
    one("SELECT COALESCE(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - MIN(created_at))) / 3600, 0)::int AS n FROM moderation_reports WHERE status = 'open'"),
    one("SELECT COUNT(*)::int AS n FROM feedback WHERE status = 'open'"),
    one("SELECT COUNT(*)::int AS n FROM moderation_actions WHERE target_kind = 'person'"),
    one("SELECT COUNT(*)::int AS n FROM moderation_actions WHERE target_kind <> 'person'"),
    one('SELECT COUNT(DISTINCT user_id)::int AS n FROM push_devices'),
    one("SELECT COUNT(*)::int AS n FROM notifications WHERE push_state IN ('pending', 'held')"),
  ]);
  const runs = await latestRuns();
  const needs: string[] = [];
  if (reports) needs.push(`${reports} open report${reports === 1 ? '' : 's'}, the oldest ${oldestReport} hour${oldestReport === 1 ? '' : 's'} old`);
  if (feedback) needs.push(`${feedback} piece${feedback === 1 ? '' : 's'} of feedback unread`);
  for (const run of runs) {
    if (run.ok === false) needs.push(`the ${run.job} job failed: ${run.error}`);
    else if (run.late) needs.push(`the ${run.job} job has not run when it should have`);
    else if (run.last_started === null) needs.push(`the ${run.job} job has never run`);
  }
  res.json({ needs_you: needs, accounts: { total: accounts, joined_today: joinedToday, joined_this_week: joinedWeek }, active: { today: activeToday, this_week: activeWeek },
    reports: { open: reports, oldest_hours: oldestReport }, feedback: { open: feedback }, moderation: { people_restricted: restricted, things_removed: removed },
    phones: { people_reachable: phones, notifications_waiting: waitingPushes }, jobs: runs,
    settings: { release: process.env.MOODIE_RELEASE || 'local', minimum_ios_version: process.env.MINIMUM_IOS_VERSION || null, maintenance: process.env.MAINTENANCE_MESSAGE || null,
      minimum_age: minimumAge(), terms_version: TERMS_VERSION, alerts: Boolean(process.env.ALERT_WEBHOOK_URL), push: Boolean(process.env.APNS_KEY), jobs_here: process.env.MOODIE_JOBS !== 'off' } });
}));

router.get('/reports', wrap(async (_req, res) => { res.json({ reports: await openReports() }); }));
router.post('/reports/:id/resolve', wrap(async (req, res) => {
  const body = z.object({ action: z.enum(['remove', 'dismiss']), reason }).parse(req.body);
  const done = await resolveReport(idOf(req.params.id), body.action, body.reason);
  if (!done) return res.status(404).json({ error: 'No open report has that number.' });
  await record(`report.${body.action}`, done.kind, done.id, { report: idOf(req.params.id), reason: body.reason, settled: done.settled });
  res.json(done);
}));
// A reported photo has to be seen to be judged. Looking is recorded.
router.get('/responses/:id/photo', wrap(async (req, res) => {
  const id = idOf(req.params.id);
  const photo = (await pool.query('SELECT asset_path, alt_text FROM entry_media WHERE entry_id = $1 LIMIT 1', [id])).rows[0];
  if (!photo) return res.status(404).json({ error: 'That response has no photo.' });
  await record('photo.view', 'response', id);
  res.json({ data_url: photo.asset_path, alt: photo.alt_text });
}));
router.post('/restore', wrap(async (req, res) => {
  const body = z.object({ kind: z.enum(['person', 'response', 'comment']), id: z.number().int().positive(), reason }).parse(req.body);
  if (!await restore(body.kind, body.id)) return res.status(404).json({ error: 'Nothing is removed or restricted under that number.' });
  await record('restore', body.kind, body.id, { reason: body.reason });
  res.json({ restored: true });
}));

/** Find one account by username, email or number, to help the person or to act on them. */
const find = async (who: string) => (await pool.query(`SELECT id, username, email, bio, created_at, last_active_at, timezone, ai_mode, email_notifications, push_notifications,
    usage_analytics, terms_version, terms_accepted_at, age_confirmed_at FROM users
  WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($1) OR id = CASE WHEN $1 ~ '^[0-9]{1,9}$' THEN $1::int END`, [who.trim()])).rows[0];
router.get('/people/:who', wrap(async (req, res) => {
  const person = await find(String(req.params.who));
  if (!person) return res.status(404).json({ error: 'Nobody has that username, email or number.' });
  const id = Number(person.id);
  const [responses, publicResponses, following, followers, sent, received, sessions, devices, reportsAbout, reportsBy, feedback] = await Promise.all([
    one('SELECT COUNT(*)::int AS n FROM diary_entries WHERE user_id = $1', [id]), one("SELECT COUNT(*)::int AS n FROM diary_entries WHERE user_id = $1 AND visibility = 'public'", [id]),
    one('SELECT COUNT(*)::int AS n FROM follows WHERE follower_id = $1', [id]), one('SELECT COUNT(*)::int AS n FROM follows WHERE followed_id = $1', [id]),
    one("SELECT COUNT(*)::int AS n FROM film_suggestions WHERE sender_id = $1 AND origin = 'sent'", [id]), one("SELECT COUNT(*)::int AS n FROM film_suggestions WHERE recipient_id = $1 AND origin = 'sent'", [id]),
    one('SELECT COUNT(*)::int AS n FROM sessions WHERE user_id = $1 AND expires_at > CURRENT_TIMESTAMP', [id]), one('SELECT COUNT(*)::int AS n FROM push_devices WHERE user_id = $1', [id]),
    one(`SELECT COUNT(*)::int AS n FROM moderation_reports r WHERE (r.target_kind = 'person' AND r.target_id = $1)
      OR (r.target_kind = 'response' AND r.target_id IN (SELECT id FROM diary_entries WHERE user_id = $1))
      OR (r.target_kind = 'comment' AND r.target_id IN (SELECT id FROM entry_comments WHERE user_id = $1))`, [id]),
    one('SELECT COUNT(*)::int AS n FROM moderation_reports WHERE reporter_id = $1', [id]), one('SELECT COUNT(*)::int AS n FROM feedback WHERE user_id = $1', [id]),
  ]);
  const restricted = (await pool.query("SELECT reason, created_at FROM moderation_actions WHERE target_kind = 'person' AND target_id = $1", [id])).rows[0] ?? null;
  // Looking someone up is itself recorded: it shows their email address.
  await record('person.view', 'person', id);
  // Links are the one thing of theirs anyone can read without an account, so they are shown here with their words.
  const links = (await pool.query(`SELECT l.id, m.title AS film, l.reason, l.created_at, l.expires_at, l.opened, l.accepted
    FROM recommendation_links l JOIN movies m ON m.id = l.movie_id
    WHERE l.sender_id = $1 AND l.revoked_at IS NULL AND l.expires_at > CURRENT_TIMESTAMP ORDER BY l.created_at DESC LIMIT 30`, [id])).rows;
  res.json({ person, restricted, counts: { responses, public_responses: publicResponses, following, followers, films_sent: sent, films_received: received,
    sessions, phones: devices, reports_about_them: reportsAbout, reports_by_them: reportsBy, feedback }, open_links: links });
}));
// Take one link down without removing the person who made it. It opens nothing from then on.
router.post('/links/:id/take-down', wrap(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const done = await pool.query('UPDATE recommendation_links SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP) WHERE id = $1 RETURNING sender_id', [id]);
  if (!done.rowCount) return res.status(404).json({ error: 'No link has that number.' });
  await record('link.take_down', 'person', Number(done.rows[0].sender_id), { link: id });
  res.json({ taken_down: id });
}));
const personAction = (action: string, body: z.ZodTypeAny, act: (id: number, input: any, person: any) => Promise<Record<string, unknown>>) =>
  router.post(`/people/:who/${action}`, wrap(async (req, res) => {
    const person = await find(String(req.params.who));
    if (!person) return res.status(404).json({ error: 'Nobody has that username, email or number.' });
    const input = body.parse(req.body ?? {});
    const result = await act(Number(person.id), input, person);
    // The record keeps the reason, never a code or anything else the person must keep to themselves.
    await record(`person.${action}`, 'person', Number(person.id), { username: person.username, reason: input.reason });
    res.json({ username: person.username, ...result });
  }));
personAction('restrict', z.object({ reason }), async (id, input) => { await restrict(id, input.reason); return { restricted: true }; });
personAction('sign-out', z.object({ reason }), async id => ({ sessions_ended: (await pool.query('DELETE FROM sessions WHERE user_id = $1 RETURNING 1', [id])).rows.length }));
// For someone locked out: after checking by other means that they are who they say, give them a new code.
// It replaces the old one and is shown once, here. They use it on the recovery screen to set a new password.
personAction('recovery-code', z.object({ reason }), async id => {
  const code = makeRecoveryCode();
  await pool.query('UPDATE users SET recovery_hash = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [id, await hashPassword(code)]);
  return { recovery_code: code };
});
// When a person asks for their account to be deleted and cannot do it themselves. The username must be typed again.
personAction('delete', z.object({ reason, confirm: z.string() }), async (id, input, person) => {
  if (input.confirm !== person.username) throw new z.ZodError([{ code: 'custom', path: ['confirm'], message: 'Type the username again in confirm to delete this account.' }]);
  await pool.query('DELETE FROM users WHERE id = $1', [id]);
  return { deleted: true };
});

router.get('/feedback', wrap(async (req, res) => {
  const status = z.enum(['open', 'closed']).default('open').parse(req.query.status);
  res.json({ feedback: (await pool.query(`SELECT f.id, f.kind, f.message, f.context, f.status, f.note, f.created_at, u.username FROM feedback f JOIN users u ON u.id = f.user_id
    WHERE f.status = $1 ORDER BY f.created_at DESC LIMIT 200`, [status])).rows });
}));
router.post('/feedback/:id/close', wrap(async (req, res) => {
  const body = z.object({ note: z.string().trim().max(1000).default('') }).parse(req.body ?? {});
  const closed = await pool.query("UPDATE feedback SET status = 'closed', note = $2, closed_at = CURRENT_TIMESTAMP WHERE id = $1 AND status = 'open' RETURNING id", [idOf(req.params.id), body.note]);
  if (!closed.rowCount) return res.status(404).json({ error: 'No open feedback has that number.' });
  await record('feedback.close', 'feedback', idOf(req.params.id), { note: body.note });
  res.json({ closed: true });
}));

// Tell everyone something: a change to the terms, a planned interruption. It appears in each person's list, and on
// their phone quietly if they allow that. Not for promotion: Apple forbids that without asking, and so does Moodie.
router.post('/announce', wrap(async (req, res) => {
  const body = z.object({ title: z.string().trim().min(3).max(80), body: z.string().trim().min(3).max(300), reason }).parse(req.body);
  const key = `announcement:${Date.now()}`;
  const sent = await pool.query(`INSERT INTO notifications(user_id, kind, category, dedupe_key, data)
    SELECT u.id, 'announcement', 'direct', $1, $2::jsonb FROM users u
    WHERE NOT EXISTS (SELECT 1 FROM moderation_actions ma WHERE ma.target_kind = 'person' AND ma.target_id = u.id)
    ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING id`, [key, JSON.stringify({ title: body.title, body: body.body })]);
  await record('announce', null, null, { title: body.title, body: body.body, reason: body.reason, people: sent.rows.length });
  res.json({ people: sent.rows.length });
}));

router.get('/metrics', wrap(async (req, res) => { res.json({ days: await totalsFor(z.coerce.number().int().min(1).max(90).default(14).parse(req.query.days)) }); }));
router.get('/jobs', wrap(async (_req, res) => { res.json({ jobs: await latestRuns() }); }));
router.post('/jobs/:name/run', wrap(async (req, res) => {
  const name = String(req.params.name);
  if (!jobs[name]) return res.status(404).json({ error: `No job is called ${name}.` });
  const result = await runJob(name, true);
  await record('job.run', 'job', null, { job: name, ok: result.ok ?? null, ran: result.ran });
  res.json(result);
}));
router.get('/log', wrap(async (_req, res) => { res.json({ log: (await pool.query('SELECT action, target_kind, target_id, detail, created_at FROM operator_log ORDER BY id DESC LIMIT 200')).rows }); }));

export default router;
