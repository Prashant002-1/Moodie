import database, { initializeDatabase } from '../config/database';
import { runJob } from '../jobs/runner';

// One pass of the notifications job, by hand. A running server does this itself every five minutes
// (see jobs/runner.ts); this is for a server started with MOODIE_JOBS=off, or for trying it out.
void (async () => {
  try {
    await initializeDatabase();
    const result = await runJob('notifications', true);
    console.log(result.ran ? `Moodie notifications: ${result.ok ? result.summary : `failed: ${result.error}`}.` : 'Moodie notifications: another server is running this job now.');
    if (result.ran && !result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(`Moodie notifications could not be delivered: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally { await database.end().catch(() => undefined); }
})();
