/**
 * One way to write a line about what the server did.
 *
 * In production each line is JSON, so it can be searched by request, person or kind. Elsewhere it is plain text.
 * Lines never hold what a person wrote, a password, a token or an email address.
 */
type Level = 'info' | 'warn' | 'error';
type Fields = Record<string, unknown>;

const production = () => process.env.NODE_ENV === 'production';
const quiet = () => process.env.NODE_ENV === 'test' && process.env.MOODIE_LOG !== 'on';

function write(level: Level, message: string, fields: Fields = {}) {
  if (quiet()) return;
  const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  if (production()) return out(JSON.stringify({ time: new Date().toISOString(), level, msg: message, ...fields }));
  const rest = Object.entries(fields).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`).join(' ');
  out(`${level === 'info' ? '' : `${level.toUpperCase()} `}${message}${rest ? `  ${rest}` : ''}`);
}

/** What went wrong, as fields. A stack is kept for errors the server did not expect. */
export const describe = (error: unknown): Fields => error instanceof Error
  ? { error: error.message, kind: error.name, code: (error as { code?: string }).code, stack: error.stack?.split('\n').slice(1, 6).map(line => line.trim()) }
  : { error: String(error) };

export const log = {
  info: (message: string, fields?: Fields) => write('info', message, fields),
  warn: (message: string, fields?: Fields) => write('warn', message, fields),
  error: (message: string, fields?: Fields) => write('error', message, fields),
};
