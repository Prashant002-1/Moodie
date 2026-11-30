/**
 * Every request gets a short reference, sent back in X-Request-Id and written with whatever the server logs
 * about it. When someone says "it failed at about nine", their reference finds the line.
 */
import { randomBytes } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { clientOf } from '../analytics/events';
import { alert } from '../services/alerts';
import { describe, log } from '../services/log';

/** A request slower than this is worth a line even when it succeeded. */
const SLOW_MS = 1500;

/** Use in a catch block in place of `res.status(500)`: the cause is kept for the log, and never sent to the client. */
export const failed = (res: Response, cause: unknown) => { res.locals.cause = cause; return res.status(500); };

export function requests(req: Request, res: Response, next: NextFunction) {
  const given = String(req.headers['x-request-id'] ?? '');
  const id = /^[A-Za-z0-9_-]{8,64}$/.test(given) ? given : randomBytes(6).toString('hex');
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
    const client = clientOf(req);
    // An operator may look someone up by email address; that part of the path is not written down.
    const path = req.originalUrl.split('?')[0].replace(/^(\/api\/operator\/people\/)[^/]+/, '$1:who');
    const fields = { id, method: req.method, path, status: res.statusCode, ms,
      user: (req as Request & { user?: { id: number } }).user?.id, app: client.version ? `${client.platform}/${client.version}` : client.platform };
    if (res.statusCode >= 500 && res.statusCode !== 503) {
      log.error('request failed', { ...fields, ...(res.locals.cause === undefined ? {} : describe(res.locals.cause)) });
      alert('errors', `a request failed: ${fields.method} ${fields.path} (reference ${id})`);
    } else if (ms > SLOW_MS) log.warn('slow request', fields);
    else if (process.env.NODE_ENV === 'production' && req.originalUrl !== '/api/health') log.info('request', fields);
  });
  next();
}
