/**
 * npm --workspace server run upkeep:daily [-- --days=30] [-- --quiet]
 * Once a day: count the last few days into metrics_daily, then delete what has passed its keeping time.
 * Counting comes first, so nothing is deleted before it has been counted. Prints the last two weeks.
 */
import database, { initializeDatabase } from '../config/database';
import { computeRecent, totalsFor } from '../analytics/metrics';
import { runJob } from '../jobs/runner';

const days = Number(process.argv.find(arg => arg.startsWith('--days='))?.slice(7)) || 3;
const percent = (value: number | undefined) => value === undefined ? '-' : `${Math.round(value * 100)}%`;
const count = (value: number | undefined) => value === undefined ? '-' : String(Math.round(value));
const sum = (totals: Record<string, number>, metric: string) => Object.entries(totals).filter(([key]) => key === metric || key.startsWith(`${metric}:`)).reduce((n, [, value]) => n + value, 0);

void (async () => {
  try {
    await initializeDatabase();
    // The same work a running server does once a day (jobs/runner.ts). With --days it recounts further back first.
    if (days > 3) await computeRecent(days);
    const result = await runJob('upkeep', true);
    console.log(result.ran ? `Moodie upkeep: ${result.ok ? result.summary : `failed: ${result.error}`}.` : 'Moodie upkeep: another server is running this job now.');
    if (result.ran && !result.ok) process.exitCode = 1;
    if (!process.argv.includes('--quiet')) {
      const byDay = await totalsFor(14);
      const columns: [string, (t: Record<string, number>) => string][] = [
        ['new', t => count(t['accounts.new'])], ['day', t => count(t['active.day'])], ['week', t => count(t['active.week'])], ['month', t => count(t['active.month'])],
        ['d/m', t => percent(t['active.stickiness'])], ['d1', t => percent(t['retention.d1'])], ['d7', t => percent(t['retention.d7'])], ['d30', t => percent(t['retention.d30'])],
        ['wrote', t => count(sum(t, 'responses.created'))], ['sent', t => count(t['recommendations.sent'])], ['replied', t => count(t['recommendations.replied'])], ['daily', t => count(t['daily.answers'])],
        ['pushed', t => count(sum(t, 'notifications.sent'))], ['opened', t => { const sent = sum(t, 'notifications.sent'); return sent ? percent(sum(t, 'notifications.opened') / sent) : '-'; }],
      ];
      console.log(['day'.padEnd(10), ...columns.map(([name]) => name.padStart(8))].join(''));
      for (const [day, totals] of Object.entries(byDay)) console.log([day, ...columns.map(([, read]) => read(totals).padStart(8))].join(''));
    }
  } catch (error) {
    console.error(`Moodie upkeep failed: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally { await database.end().catch(() => undefined); }
})();
