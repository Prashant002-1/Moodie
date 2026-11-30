/**
 * Counting requests against a limit, in the database so every server instance sees the same count.
 *
 * One statement per count. A window that has ended is started again by the same statement, so nothing has to be
 * deleted on the way in; rows that are no longer needed are removed once a day (services/upkeep.ts).
 * Keys are hashed, so the table never holds an address, a session or a name.
 */
import { NextFunction, Request, Response } from 'express';
import pool from '../config/database';
import { hashToken, readSessionToken } from './sessionService';

/** Count one more for `key` and return how many there have been in the current window. */
export async function countAgainst(key: string, windowSeconds: number) {
  const result = await pool.query<{ attempts: number }>(`INSERT INTO auth_attempts (key, attempts, expires_at)
    VALUES ($1, 1, CURRENT_TIMESTAMP + ($2::int * INTERVAL '1 second'))
    ON CONFLICT (key) DO UPDATE SET
      attempts = CASE WHEN auth_attempts.expires_at < CURRENT_TIMESTAMP THEN 1 ELSE auth_attempts.attempts + 1 END,
      expires_at = CASE WHEN auth_attempts.expires_at < CURRENT_TIMESTAMP THEN EXCLUDED.expires_at ELSE auth_attempts.expires_at END
    RETURNING attempts`, [hashToken(key), windowSeconds]);
  return Number(result.rows[0].attempts);
}

const tooMany = (res: Response, seconds: number, message: string) => {
  res.setHeader('Retry-After', String(seconds));
  return res.status(429).json({ error: message });
};
const addressOf = (req: Request) => req.ip || req.socket.remoteAddress || 'unknown';

export const limits = {
  /** Sign-in, sign-up, recovery and other password-checked requests from one address. */
  auth: { most: 40, seconds: 900 },
  /** Sign-in attempts against one account, from anywhere. High enough that a person mistyping is never locked out. */
  account: { most: 20, seconds: 900 },
  /** Changes made in one signed-in session. Far above what a person does by hand. */
  writes: { most: 300, seconds: 300 },
  /** Changes from one address with no session (anything but the sign-in routes, which have their own limit). */
  anonymous: { most: 60, seconds: 300 },
  /** Follows by one person. Each one can tell someone, so this is what stops follow-and-unfollow being used to pester. */
  follows: { most: 60, seconds: 600 },
  /** Films sent by one person. */
  sends: { most: 40, seconds: 600 },
};

export const limitAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (await countAgainst(`auth:${addressOf(req)}`, limits.auth.seconds) > limits.auth.most) return tooMany(res, limits.auth.seconds, 'Too many attempts. Try again in 15 minutes.');
    next();
  } catch (error) { next(error); }
};
/** For sign-in: also counts against the account being tried, so many addresses cannot share out the guessing. */
export async function accountTriedTooOften(identifier: string) {
  return await countAgainst(`account:${identifier}`, limits.account.seconds) > limits.account.most;
}

/** Every change made through the API is counted against the session making it, or the address when there is none. */
export const limitWrites = async (req: Request, res: Response, next: NextFunction) => {
  // Sign-in routes and the operator console each have their own limit.
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path.startsWith('/auth/') || req.path.startsWith('/operator/')) return next();
  try {
    const token = readSessionToken(req);
    const [key, limit] = token ? [`writes:${token}`, limits.writes] : [`anonymous:${addressOf(req)}`, limits.anonymous];
    if (await countAgainst(key, limit.seconds) > limit.most) return tooMany(res, limit.seconds, 'That is a lot at once. Try again in a few minutes.');
    next();
  } catch (error) { next(error); }
};
/** A limit on one kind of action by one person. Returns true when they are over it. */
export async function overLimit(kind: 'follows' | 'sends', userId: number) {
  return await countAgainst(`${kind}:${userId}`, limits[kind].seconds) > limits[kind].most;
}
