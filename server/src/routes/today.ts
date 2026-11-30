import express, { Response } from 'express';
import { failed } from '../middleware/requests';
import { z } from 'zod';
import pool from '../config/database';
import { activitySeen } from '../controllers/discoveryController';
import { filmsFor } from '../discovery/service';
import { AuthRequest, authenticateToken } from '../middleware/auth';
import { inbox, markOpened, markRead, preferencesFor, setPreferences, unread, validTimezone } from '../notifications/center';
import { categories } from '../notifications/policy';
import { DailyError, answerDaily, clearDaily, dailyFor, dayBefore, defaultDay, memoryFor } from '../services/daily';
import { enjoymentSchema, summarizeSuggestions } from '../services/suggestionService';
import { choose, picksFor, tonightFor, unchoose } from '../services/tonight';

// What there is to come back for: today's question, what is waiting, what is new, a memory, one film.
// Mounted at /api itself, so each route asks for an account on its own: a blanket guard here would answer for every other path.
const router = express.Router();
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(day => !Number.isNaN(Date.parse(`${day}T00:00:00Z`)), 'Not a date');
const dayOf = (value: unknown) => value === undefined ? defaultDay() : daySchema.parse(value);
const handle = (fn: (req: AuthRequest, res: Response, user: number) => Promise<unknown>) => async (req: AuthRequest, res: Response) => {
  try { await fn(req, res, req.user!.id); }
  catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid request' });
    if (error instanceof DailyError) return res.status(error.status).json({ error: error.message });
    failed(res, error).json({ error: 'This could not be loaded' });
  }
};

router.get('/daily', authenticateToken, handle(async (req, res, user) => {
  const day = dayOf(req.query.day);
  // Yesterday's question is over, so its answers are open to read: something to look at before answering today's.
  const [today, previous] = await Promise.all([dailyFor(user, day), dailyFor(user, dayBefore(day))]);
  res.json({ ...today, previous: { ...previous, answers: previous.answers.slice(0, 6) } });
}));
router.put('/daily/answer', authenticateToken, handle(async (req, res, user) => {
  const body = z.object({ day: daySchema, movieId: z.number().int().positive(), enjoyment: enjoymentSchema.nullable().optional() }).parse(req.body);
  res.json(await answerDaily(user, body.day, body.movieId, body.enjoyment));
}));
router.delete('/daily/answer', authenticateToken, handle(async (req, res, user) => {
  res.json(await clearDaily(user, daySchema.parse(req.query.day)));
}));

router.get('/today', authenticateToken, handle(async (req, res, user) => {
  const day = dayOf(req.query.day);
  const [daily, waiting, activity, memory, paths, unreadCount, tonight] = await Promise.all([dailyFor(user, day), summarizeSuggestions(user), activitySeen(user), memoryFor(user, day), filmsFor(user, 1, 0), unread(user), picksFor(user, day)]);
  res.json({
    day,
    question: { id: daily.question.id, prompt: daily.question.prompt, answered: Boolean(daily.mine), mine: daily.mine, friends: daily.answered.following, total: daily.answered.total },
    waiting: { to_watch: waiting.received_new, reminders_due: waiting.reminders_due, to_reply: waiting.received_to_reply },
    activity: { unseen: activity.unseen, new_responses: activity.unseenResponses, seen_at: activity.seenAt },
    notifications: { unread: unreadCount },
    memory,
    tonight,
    film: paths.films[0] ?? null,
    diary: paths.diary,
    connected: paths.connected,
  });
}));

// Tonight: a few films to choose one from, and the one that was chosen.
const withinSchema = z.coerce.number().int().min(30).max(600).optional();
router.get('/tonight', authenticateToken, handle(async (req, res, user) => {
  res.json(await tonightFor(user, dayOf(req.query.day), withinSchema.parse(req.query.within)));
}));
router.put('/tonight/pick', authenticateToken, handle(async (req, res, user) => {
  const body = z.object({ day: daySchema, movieId: z.number().int().positive(), suggestionId: z.number().int().positive().nullable().optional(), tell: z.boolean().optional() }).strict().parse(req.body);
  res.json(await choose(user, body.day, body.movieId, body.suggestionId, body.tell));
}));
router.delete('/tonight/pick', authenticateToken, handle(async (req, res, user) => {
  const day = daySchema.parse(req.query.day);
  await unchoose(user, day);
  res.json(await tonightFor(user, dayOf(req.query.today ?? day)));
}));

// The person's notifications: the list, what is unread, and what they have switched off.
const timezone = z.string().min(1).max(64).refine(validTimezone, 'Unknown timezone');
router.get('/notifications', authenticateToken, handle(async (req, res, user) => {
  const query = z.object({ limit: z.coerce.number().int().min(1).max(60).default(30), before: z.coerce.number().int().positive().optional() }).parse(req.query);
  res.json(await inbox(user, query.limit, query.before));
}));
router.post('/notifications/read', authenticateToken, handle(async (req, res, user) => {
  const body = z.object({ ids: z.array(z.number().int().positive()).min(1).max(200).optional() }).parse(req.body ?? {});
  res.json({ unread: await markRead(user, body.ids) });
}));
router.post('/notifications/:id/opened', authenticateToken, handle(async (req, res, user) => {
  const kind = await markOpened(user, z.coerce.number().int().positive().parse(req.params.id));
  if (!kind) return res.status(404).json({ error: 'Notification not found' });
  res.json({ unread: await unread(user) });
}));
router.get('/notifications/preferences', authenticateToken, handle(async (_req, res, user) => {
  res.json(await preferencesFor(user));
}));
router.patch('/notifications/preferences', authenticateToken, handle(async (req, res, user) => {
  const hour = z.number().int().min(0).max(23);
  const body = z.object({ categories: z.record(z.enum(categories as [string, ...string[]]), z.boolean()).optional(),
    quiet: z.object({ start: hour, end: hour }).optional(), timezone: timezone.optional() }).strict().parse(req.body);
  res.json(await setPreferences(user, body));
}));

// A phone that wants notifications. A token moves to whoever signed in on that phone last.
const tokenSchema = z.string().regex(/^[0-9a-f]{64,200}$/);
router.put('/devices', authenticateToken, handle(async (req, res, user) => {
  const body = z.object({ token: tokenSchema, environment: z.enum(['sandbox', 'production']), timezone: timezone.optional() }).parse(req.body);
  // The phone knows where the person is; that is what keeps a notification out of their night.
  if (body.timezone) await pool.query('UPDATE users SET timezone = $2 WHERE id = $1', [user, body.timezone]);
  await pool.query(`INSERT INTO push_devices(token, user_id, environment) VALUES ($1, $2, $3)
    ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, environment = EXCLUDED.environment, seen_at = CURRENT_TIMESTAMP`, [body.token, user, body.environment]);
  res.status(204).end();
}));
router.delete('/devices/:token', authenticateToken, handle(async (req, res, user) => {
  await pool.query('DELETE FROM push_devices WHERE token = $1 AND user_id = $2', [tokenSchema.parse(req.params.token), user]);
  res.status(204).end();
}));

export default router;
