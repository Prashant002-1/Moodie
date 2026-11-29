import database, { initializeDatabase } from '../config/database';
import { deliverPending } from '../notifications/mailer';
import { queueDueReminders } from '../notifications/outbox';
import { planAll } from '../notifications/planner';
import { configuredPusher, deliverNotifications } from '../notifications/push';

// One pass: queue reminders that have come due, then hand every pending email to
// the mailer. Nothing runs this on a schedule. With no provider connected the
// default mailer sends nothing and marks each row skipped.
void (async () => {
  try {
    await initializeDatabase();
    const reminders = await queueDueReminders();
    const { sent, skipped, failed } = await deliverPending();
    const pusher = configuredPusher();
    // Decide what, if anything, to tell each person now; then send what is due to their phones.
    const plan = await planAll();
    const phones = await deliverNotifications(pusher).finally(() => pusher.close?.());
    console.log(`Moodie notifications: ${reminders} due reminder${reminders === 1 ? '' : 's'} queued; email ${sent} sent, ${skipped} skipped, ${failed} failed; planned ${JSON.stringify(plan.planned)} for ${plan.people} people; phone ${phones.sent} sent, ${phones.held} held, ${phones.skipped} skipped, ${phones.failed} failed.`);
    if (failed || phones.failed) process.exitCode = 1;
  } catch (error) {
    console.error(`Moodie notifications could not be delivered: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally { await database.end().catch(() => undefined); }
})();
