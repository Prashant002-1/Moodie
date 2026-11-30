/** The older operator tool. It opens the database itself, so with the embedded database the API must be stopped first.
 * Prefer `ops`, which works while the server is running (docs/RUNBOOK.md).
 * Usage: npx tsx server/src/scripts/moderateCommunity.ts list
 *        npx tsx server/src/scripts/moderateCommunity.ts resolve REPORT_ID remove|dismiss REASON
 */
import pool, { initializeDatabase } from '../config/database';
import { z } from 'zod';
import { openReports, resolveReport } from '../services/moderation';

async function main() {
  const [command, rawID, rawAction, ...reasonParts] = process.argv.slice(2);
  await initializeDatabase();
  if (command === 'list') { console.log(JSON.stringify(await openReports(), null, 2)); return; }
  if (command !== 'resolve') throw new Error('Use list, or resolve REPORT_ID remove|dismiss REASON');
  const id = z.coerce.number().int().positive().parse(rawID);
  const action = z.enum(['remove', 'dismiss']).parse(rawAction);
  const reason = z.string().trim().min(5).max(1000).parse(reasonParts.join(' '));
  if (!await resolveReport(id, action, reason)) throw new Error('Open report not found');
  console.log(`Report ${id} resolved: ${action}`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
