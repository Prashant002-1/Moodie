import express, { Response } from 'express';
import { z } from 'zod';
import { batchSchema, clientOf, record } from '../analytics/events';
import { AuthRequest, authenticateToken } from '../middleware/auth';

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

export default router;
