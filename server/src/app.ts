import './config/env';
import database from './config/database';
import express from 'express';
import { readFile } from 'fs/promises';
import path from 'path';
import authRoutes from './routes/auth';
import catalogRoutes from './routes/catalog';
import diaryRoutes from './routes/diary';
import discoveryRoutes from './routes/discovery';
import pathRoutes from './routes/paths';
import todayRoutes from './routes/today';
import { requests } from './middleware/requests';
import operatorRoutes from './routes/operator';
import { gateFor } from './services/requirements';
import { limitWrites } from './services/rateLimit';
import usageRoutes from './routes/usage';
import libraryRoutes from './routes/library';
import safetyRoutes from './routes/safety';
import recommendationRoutes from './routes/recommendations';
import suggestionRoutes from './routes/suggestions';
import linkRoutes, { openLink, withPreview } from './routes/links';
import { webContentPolicy, webPermissions } from './config/webPolicy';
import devRoutes from './routes/dev';

const app = express();

app.disable('x-powered-by');
app.use(requests);
if (process.env.TRUST_PROXY_HOPS) app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (_req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    // The API answers with data, never a page: nothing it sends may be framed, run or loaded as a resource elsewhere.
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  } else {
    // A page of the app itself: say what it may load, and that it asks for no device powers.
    res.setHeader('Content-Security-Policy', webContentPolicy);
    res.setHeader('Permissions-Policy', webPermissions);
  }
  // Browsers that have reached Moodie over HTTPS once keep to it. Sent only where HTTPS is how it is served.
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
// Cross-origin forms cannot supply this header. CORS is deliberately not enabled.
app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && (req.get('X-Moodie-Request') !== '1' || req.get('Sec-Fetch-Site') === 'cross-site')) {
    return res.status(403).json({ error: 'Reload Moodie and try again.' });
  }
  next();
});
app.use(express.json({ limit: '3mb' }));
app.use('/api', limitWrites);

app.get('/api/health', async (_req, res) => {
  try { await database.query('SELECT 1'); } catch { return res.status(503).json({ status: 'unavailable', error: 'Database is unavailable' }); }
  res.json({
    status: 'OK',
    scope: process.env.MOODIE_DATA_SCOPE === 'verification' ? 'verification' : 'application',
    release: process.env.MOODIE_RELEASE || 'local',
    message: 'Moodie diary API is running',
    // So an app can tell, before it signs anyone in, that the server is being worked on or that it must update.
    maintenance: Boolean(process.env.MAINTENANCE_MESSAGE?.trim()),
    minimum_ios_version: process.env.MINIMUM_IOS_VERSION?.trim() || null,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/operator', operatorRoutes);
// Maintenance, or an app too old to be served correctly: said plainly, in place of whatever error would have followed.
app.use('/api', (req, res, next) => {
  const gate = gateFor(req);
  if (!gate) return next();
  if (gate.status === 503) res.setHeader('Retry-After', '300');
  res.status(gate.status).json({ error: gate.error, code: gate.code, ...(gate.minimum ? { minimum: gate.minimum } : {}) });
});
app.use('/api/auth', authRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/diary', diaryRoutes);
app.use('/api/discovery', pathRoutes);
app.use('/api/discovery', discoveryRoutes);
app.use('/api/library', libraryRoutes);
app.use('/api/safety', safetyRoutes);
app.use('/api/recommendations', recommendationRoutes);
app.use('/api/suggestions', suggestionRoutes);
app.use('/api/links', linkRoutes);
app.use('/api', todayRoutes);
app.use('/api', usageRoutes);
// Previews for people building Moodie. Never registered in production.
if (process.env.NODE_ENV !== 'production') app.use('/api/dev', devRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found' }));

if (process.env.NODE_ENV === 'production' && !process.env.VERCEL) {
  const webRoot = path.resolve(__dirname, '../../dist');
  // Built files carry a hash of their content in their name, so a browser may keep them for good. The page itself is always asked for again.
  app.use(express.static(webRoot, { index: false, setHeaders: (res, file) => {
    res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
  } }));
  // A recommendation link, as a messaging app or a browser first asks for it: the app's page, with the film and the sender in its head.
  app.get('/r/:token', async (req, res, next) => {
    try {
      const page = await readFile(path.join(webRoot, 'index.html'), 'utf8');
      const link = /^[A-Za-z0-9_-]{22,64}$/.test(req.params.token) ? await openLink(req.params.token) : null;
      res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.type('html').send(withPreview(page, link));
    } catch (error) { next(error); }
  });
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(path.join(webRoot, 'index.html'));
  });
}

app.use((error: { status?: number; type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = error.status === 413 ? 413 : error.type === 'entity.parse.failed' ? 400 : 500;
  // The cause goes to the log with the request's reference; the person is told only that it failed, and the reference.
  if (status === 500) res.locals.cause = error;
  res.status(status).json(status === 413 ? { error: 'That upload is too large.' } : status === 400 ? { error: 'Invalid request body.' }
    : { error: 'The request could not be completed. Try again.', reference: res.locals.requestId });
});

export default app;
