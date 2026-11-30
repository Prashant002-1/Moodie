/**
 * Everything Moodie holds about one person, for that person.
 *
 * It is driven by the schema, not by a list kept by hand: every table with a column that points at
 * `users` is read for the rows that are theirs. A table added later is therefore included without
 * anyone remembering to add it, and a test fails if a table is neither covered nor declared not personal.
 */
import pool from '../config/database';
import { visiblePerson } from './communitySafety';

/** Never leaves the server, in any form. */
const secret = new Set(['password_hash', 'recovery_hash', 'token_hash', 'request_hash', 'client_request_id', 'seed_key', 'push_claimed_at', 'claimed_at']);
/** Tables that hold nothing about a person. */
export const notPersonal = new Set(['movies', 'genres', 'movie_genres', 'schema_migrations', 'moodie_deploy_migrations', 'metrics_daily', 'auth_attempts', 'moderation_actions', 'job_runs', 'operator_log']);
/**
 * For these, only the named columns make a row the person's own. A report names the person who made it;
 * a report someone else made about them stays with moderation, to protect whoever made it.
 */
const ownedBy: Record<string, string[]> = { moderation_reports: ['reporter_id'], notifications: ['user_id'] };
/** Rows that hang off the person's own rows without naming them. */
const attached: Record<string, string> = {
  entry_media: 'SELECT em.* FROM entry_media em JOIN diary_entries de ON de.id = em.entry_id WHERE de.user_id = $1',
  suggestion_replies: 'SELECT r.* FROM suggestion_replies r JOIN film_suggestions s ON s.id = r.suggestion_id WHERE s.sender_id = $1 OR s.recipient_id = $1',
};

/** Every table and the columns in it that point at a person. */
export async function personColumns() {
  const result = await pool.query<{ table_name: string; column_name: string }>(`SELECT kcu.table_name, kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
    JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public' AND ccu.table_name = 'users' AND ccu.column_name = 'id'
    ORDER BY kcu.table_name, kcu.column_name`);
  const tables: Record<string, string[]> = {};
  for (const row of result.rows) (tables[row.table_name] ??= []).push(row.column_name);
  return tables;
}
export async function allTables() {
  return (await pool.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`)).rows.map(row => row.table_name);
}
export const coveredTables = async () => new Set(['users', ...Object.keys(await personColumns()), ...Object.keys(attached)]);

const safeName = (name: string) => { if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unexpected name in schema: ${name}`); return name; };

export async function exportAccount(userId: number) {
  const account = (await pool.query('SELECT * FROM users WHERE id = $1', [userId])).rows[0];
  if (!account) return null;
  const columns = await personColumns();
  const tables: Record<string, Record<string, unknown>[]> = {};
  const others = new Set<number>();
  for (const [table, found] of Object.entries(columns)) {
    const own = ownedBy[table] ?? found;
    const rows = (await pool.query(`SELECT * FROM ${safeName(table)} WHERE ${own.map(column => `${safeName(column)} = $1`).join(' OR ')}`, [userId])).rows;
    for (const row of rows) for (const column of found) if (row[column] && Number(row[column]) !== userId) others.add(Number(row[column]));
    tables[table] = rows;
  }
  for (const [table, sql] of Object.entries(attached)) tables[table] = (await pool.query(sql, [userId])).rows;
  for (const rows of Object.values(tables)) for (const row of rows) {
    for (const key of Object.keys(row)) if (secret.has(key)) delete row[key];
    // Enough of a phone's address to tell two phones apart, and no more.
    if (typeof row.token === 'string') row.token = `…${row.token.slice(-6)}`;
  }
  for (const key of Object.keys(account)) if (secret.has(key)) delete account[key];
  // Other people appear by number in the rows above. Their names, where the person may see them.
  const people = others.size ? (await pool.query(`SELECT u.id, u.username FROM users u WHERE u.id = ANY($2::int[]) AND ${visiblePerson('$1', 'u.id')}`, [userId, [...others]])).rows : [];
  const films = new Set<number>();
  for (const rows of Object.values(tables)) for (const row of rows) if (row.movie_id) films.add(Number(row.movie_id));
  const titles = films.size ? (await pool.query('SELECT id, title FROM movies WHERE id = ANY($1::int[])', [[...films]])).rows : [];
  return {
    about: 'Everything Moodie holds about your account. Passwords and sign-in tokens are stored only as hashes and are left out. Other people appear by number; "people" gives the names of those you can see.',
    exported_at: new Date().toISOString(),
    account,
    ...tables,
    people: Object.fromEntries(people.map(row => [row.id, row.username])),
    films: Object.fromEntries(titles.map(row => [row.id, row.title])),
  };
}
