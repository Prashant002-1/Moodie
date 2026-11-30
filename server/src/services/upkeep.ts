/**
 * How long Moodie keeps what it does not need for ever. Run once a day (see scripts/dailyUpkeep.ts).
 * A person's own films, words and recommendations are not here: those are theirs until they delete them.
 */
import pool from '../config/database';

export const keep = {
  /** What the app observed, and the days people used it: long enough to set a month beside the same month a year before. */
  usageMonths: 13,
  /** A notification that was read is history after three months; one never read, after six. */
  readNotificationDays: 90,
  notificationDays: 180,
  /** A queued email that was sent, skipped or failed. */
  outboxDays: 90,
  /** A phone that has not been seen for this long has almost certainly gone; Apple suggests dropping these. */
  deviceDays: 180,
};

export async function purgeExpired() {
  const removed: Record<string, number> = {};
  const run = async (name: string, sql: string) => { removed[name] = (await pool.query(`${sql} RETURNING 1`)).rows.length; };
  await run('usage_events', `DELETE FROM usage_events WHERE occurred_at < CURRENT_TIMESTAMP - INTERVAL '${keep.usageMonths} months'`);
  await run('active_days', `DELETE FROM active_days WHERE day < CURRENT_DATE - INTERVAL '${keep.usageMonths} months'`);
  await run('notifications', `DELETE FROM notifications WHERE updated_at < CURRENT_TIMESTAMP - INTERVAL '${keep.notificationDays} days'
    OR (read_at IS NOT NULL AND updated_at < CURRENT_TIMESTAMP - INTERVAL '${keep.readNotificationDays} days')`);
  await run('notification_outbox', `DELETE FROM notification_outbox WHERE status <> 'pending' AND updated_at < CURRENT_TIMESTAMP - INTERVAL '${keep.outboxDays} days'`);
  await run('push_devices', `DELETE FROM push_devices WHERE seen_at < CURRENT_TIMESTAMP - INTERVAL '${keep.deviceDays} days'`);
  await run('job_runs', "DELETE FROM job_runs WHERE started_at < CURRENT_TIMESTAMP - INTERVAL '30 days'");
  await run('sessions', 'DELETE FROM sessions WHERE expires_at < CURRENT_TIMESTAMP');
  await run('auth_attempts', 'DELETE FROM auth_attempts WHERE expires_at < CURRENT_TIMESTAMP');
  return removed;
}
