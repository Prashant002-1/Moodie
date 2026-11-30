/**
 * What the web app's own pages may load and do, sent with every page (not with API answers, which
 * carry a stricter one). The app is served from the same origin as its API; artwork comes from TMDB.
 * Inline styles are allowed because React writes them; inline and third-party scripts are not.
 * vercel.json carries the same text for the hosted build: a test keeps the two the same.
 */
export const webContentPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://image.tmdb.org https://www.themoviedb.org",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
/** Nothing in Moodie uses a microphone, a location or a payment sheet. The camera is only ever the phone's own photo picker. */
export const webPermissions = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()';
