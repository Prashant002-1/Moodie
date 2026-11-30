import { Request, Response, NextFunction } from 'express';
import pool from '../config/database';
import { clearSessionCookie, hashToken, readSessionToken } from '../services/sessionService';
import { localHour } from '../notifications/center';
import { noteHour } from '../notifications/policy';
import { clientOf } from '../analytics/events';
import { inBackground } from '../services/background';

export interface AuthRequest extends Request {
  user?: { id: number; email: string; username: string; bio: string; ai_mode: 'on' | 'off' | null; email_notifications: boolean; push_notifications: boolean; usage_analytics: 'unset' | 'on' | 'off' };
}

const authenticate = (required: boolean) => async (req: AuthRequest, res: Response, next: NextFunction) => {
  const token = readSessionToken(req);
  if (!token) {
    if (required || req.headers.authorization || req.headers.cookie?.includes('moodie_session=')) return res.status(401).json({ error: 'Sign in to continue.' });
    return next();
  }
  try {
    const result = await pool.query(
      `SELECT u.id, u.email, u.username, u.bio, u.ai_mode, u.email_notifications, u.push_notifications, u.usage_analytics, u.timezone, u.active_hours,
         (u.last_active_at IS NULL OR u.last_active_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes') AS stale,
         (u.last_active_at IS NULL OR u.last_active_at < CURRENT_TIMESTAMP - INTERVAL '30 minutes') AS arriving
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > CURRENT_TIMESTAMP`, [hashToken(token)],
    );
    if (!result.rowCount) {
      clearSessionCookie(res);
      return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
    }
    const { timezone, active_hours, stale, arriving, ...user } = result.rows[0];
    req.user = user;
    // When they were last here, noted at most every five minutes. Each time they arrive after half an hour away,
    // the hour of their own day is counted, which is how Moodie learns when they usually open it.
    // Not awaited: a request never waits on it or fails because of it (see services/background.ts).
    if (stale) {
      const hour = arriving ? localHour(timezone, new Date()) : null;
      const noted = hour === null ? null : noteHour(active_hours, hour);
      inBackground(noted
        ? pool.query('UPDATE users SET last_active_at = CURRENT_TIMESTAMP, active_hours = $2::smallint[], usual_hour = $3 WHERE id = $1', [user.id, noted.hours, noted.usual])
        : pool.query('UPDATE users SET last_active_at = CURRENT_TIMESTAMP WHERE id = $1', [user.id]));
      // When this session was last used, so a person can tell their sessions apart.
      inBackground(pool.query('UPDATE sessions SET last_seen_at = CURRENT_TIMESTAMP WHERE token_hash = $1', [hashToken(token)]));
      // The day they used Moodie, for counting how many people do. Not kept for someone who objected,
      // or whose browser sends the Global Privacy Control signal.
      if (user.usage_analytics !== 'off' && req.headers['sec-gpc'] !== '1') {
        inBackground(pool.query(`INSERT INTO active_days(user_id, day, platform) VALUES ($1, (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, $2) ON CONFLICT DO NOTHING`, [user.id, clientOf(req).platform]));
      }
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.originalUrl.startsWith('/api/auth/')) {
      const restricted = await pool.query("SELECT 1 FROM moderation_actions WHERE target_kind = 'person' AND target_id = $1", [req.user!.id]);
      if (restricted.rowCount) return res.status(403).json({ error: 'This account is restricted. You can still manage or delete your account.' });
    }
    next();
  } catch (error) { next(error); }
};

export const authenticateToken = authenticate(true);
export const optionalAuthentication = authenticate(false);
