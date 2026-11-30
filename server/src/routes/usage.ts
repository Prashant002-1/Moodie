import express, { Response } from 'express';
import { z } from 'zod';
import { batchSchema, clientOf, record } from '../analytics/events';
import pool from '../config/database';
import { AuthRequest, authenticateToken } from '../middleware/auth';
import { alert } from '../services/alerts';
import { countAgainst } from '../services/rateLimit';

const router = express.Router();

/**
 * What the app observed. Kept only for a person who agreed; for anyone else the request succeeds,
 * nothing is stored, and `recording` tells the app to stop sending.
 */
router.post('/events', authenticateToken, async (req: AuthRequest, res: Response, next) => {
  try {
    if (req.user!.usage_analytics !== 'on') return res.json({ recording: false, accepted: 0 });
    const batch = batchSchema.parse(req.body);
    res.json({ recording: true, accepted: await record(req.user!.id, batch, clientOf(req)) });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid events' });
    next(error);
  }
});

/**
 * Something a person wants the people who make Moodie to know. Kept with which screen and which app it came from,
 * and nothing else about the phone. At most ten a day from one person.
 */
router.post('/feedback', authenticateToken, async (req: AuthRequest, res: Response, next) => {
  try {
    const body = z.object({ kind: z.enum(['problem', 'idea', 'other']), message: z.string().trim().min(1).max(4000),
      screen: z.string().trim().regex(/^[a-z_/-]{1,40}$/).optional() }).strict().parse(req.body);
    if (await countAgainst(`feedback:${req.user!.id}`, 86_400) > 10) { res.setHeader('Retry-After', '86400'); return res.status(429).json({ error: 'Thank you. That is enough for one day; send more tomorrow.' }); }
    const client = clientOf(req);
    await pool.query('INSERT INTO feedback(user_id, kind, message, context) VALUES ($1, $2, $3, $4::jsonb)',
      [req.user!.id, body.kind, body.message, JSON.stringify({ screen: body.screen ?? null, platform: client.platform, version: client.version })]);
    if (body.kind === 'problem') alert('feedback', 'someone reported a problem from inside the app');
    res.status(201).json({ received: true });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Write a message of up to 4,000 characters.' });
    next(error);
  }
});

export default router;
