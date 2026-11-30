/**
 * The work Moodie does on a clock, run by the server itself.
 *
 * Nothing outside has to be set up: a server that is running does its own scheduled work. With several servers,
 * each asks the database before starting and only one gets a yes, so a job never runs twice at once.
 * Every run is recorded in `job_runs` with how it ended. A job that fails alerts the operator and is tried
 * again at its next time; it never takes the server down.
 *
 * MOODIE_JOBS=off stops a server from running jobs (for a second server kept only for requests).
 */
import pool from '../config/database';
import { computeRecent } from '../analytics/metrics';
import { deliverPending } from '../notifications/mailer';
import { queueDueReminders } from '../notifications/outbox';
import { planAll } from '../notifications/planner';
import { configuredPusher, deliverNotifications } from '../notifications/push';
import { alert } from '../services/alerts';
import { describe, log } from '../services/log';
import { purgeExpired } from '../services/upkeep';

const MINUTE = 60_000;
export interface Job { every: number; run: () => Promise<string> }

export const jobs: Record<string, Job> = {
  /** Reminders that have come due, queued email, what each person should hear now, and what is waiting to go to a phone. */
  notifications: { every: 5 * MINUTE, run: async () => {
    const reminders = await queueDueReminders();
    const email = await deliverPending();
    const plan = await planAll();
    const pusher = configuredPusher();
    const phones = await deliverNotifications(pusher).finally(() => pusher.close?.());
    if (email.failed || phones.failed) throw new Error(`delivery failed for ${email.failed} emails and ${phones.failed} phone notifications`);
    return `${reminders} reminders queued; email ${email.sent} sent, ${email.skipped} skipped; planned ${Object.values(plan.planned).reduce((n, count) => n + (count ?? 0), 0)} for ${plan.people} people; phone ${phones.sent} sent, ${phones.held} held, ${phones.skipped} skipped`;
  } },
  /** The day's totals, then deleting what has passed its keeping time. Counting comes first. */
  upkeep: { every: 24 * 60 * MINUTE, run: async () => {
    const totals = await computeRecent(3);
    const removed = await purgeExpired();
    return `${totals} totals stored; removed ${Object.entries(removed).filter(([, n]) => n).map(([name, n]) => `${n} ${name}`).join(', ') || 'nothing'}`;
  } },
};

/** A run that has not finished after this long is taken to have died with its server, and the job may start again. */
const ABANDONED_AFTER = 30 * MINUTE;

/**
 * Ask to run a job now. The answer is the run's id, or null when another server has it or it is not yet due.
 * `force` ignores "not yet due" (the operator asked) but never runs alongside a run in progress.
 */
export async function claim(name: string, every: number, force = false, now = new Date()) {
  return pool.transaction(async client => {
    // One claim at a time for each job, across every server.
    await client.query('SELECT pg_advisory_xact_lock(5604417, hashtext($1))', [name]);
    const latest = (await client.query<{ started_at: string; finished_at: string | null }>('SELECT started_at, finished_at FROM job_runs WHERE job = $1 ORDER BY started_at DESC, id DESC LIMIT 1', [name])).rows[0];
    if (latest) {
      const age = now.getTime() - new Date(latest.started_at).getTime();
      if (!latest.finished_at && age < ABANDONED_AFTER) return null;
      if (!force && age < every) return null;
    }
    return Number((await client.query<{ id: number }>('INSERT INTO job_runs(job, started_at) VALUES ($1, $2) RETURNING id', [name, now])).rows[0].id);
  });
}

export async function runJob(name: string, force = false, now = new Date()): Promise<{ ran: boolean; ok?: boolean; summary?: string; error?: string }> {
  const job = jobs[name];
  if (!job) throw new Error(`No job is called ${name}`);
  const id = await claim(name, job.every, force, now);
  if (id === null) return { ran: false };
  const started = Date.now();
  try {
    const summary = await job.run();
    await pool.query('UPDATE job_runs SET finished_at = CURRENT_TIMESTAMP, ok = TRUE, summary = $2 WHERE id = $1', [id, summary]);
    log.info(`job ${name} finished`, { job: name, ms: Date.now() - started, summary });
    return { ran: true, ok: true, summary };
  } catch (error) {
    const message = (error as Error).message;
    await pool.query('UPDATE job_runs SET finished_at = CURRENT_TIMESTAMP, ok = FALSE, error = $2 WHERE id = $1', [id, message.slice(0, 2000)]).catch(() => undefined);
    log.error(`job ${name} failed`, { job: name, ms: Date.now() - started, ...describe(error) });
    alert('job', `the ${name} job failed: ${message.slice(0, 200)}`);
    return { ran: true, ok: false, error: message };
  }
}

/** The newest run of each job, for the operator and for deciding whether scheduled work is keeping up. */
export async function latestRuns() {
  const rows = (await pool.query(`SELECT DISTINCT ON (job) job, started_at, finished_at, ok, summary, error FROM job_runs ORDER BY job, started_at DESC, id DESC`)).rows;
  return Object.keys(jobs).map(name => {
    const row = rows.find(r => r.job === name);
    const age = row ? Date.now() - new Date(row.started_at).getTime() : null;
    // Late means twice its interval has passed with no run: the server that does the work is not doing it.
    return { job: name, every_minutes: jobs[name].every / MINUTE, last_started: row?.started_at ?? null, last_finished: row?.finished_at ?? null, ok: row?.ok ?? null,
      summary: row?.summary ?? null, error: row?.error ?? null, late: age === null ? null : age > jobs[name].every * 2 };
  });
}

let timer: NodeJS.Timeout | undefined, working = false;
/** Start looking once a minute for work that is due. Returns a function that stops it and waits for a run in progress. */
export function startJobs() {
  if (process.env.MOODIE_JOBS === 'off' || timer) return async () => undefined;
  const tick = async () => {
    if (working) return;
    working = true;
    try { for (const name of Object.keys(jobs)) await runJob(name).catch(error => log.error(`job ${name} could not start`, describe(error))); }
    finally { working = false; }
  };
  timer = setInterval(() => void tick(), MINUTE);
  timer.unref();
  // Soon after starting, not at once: let the server begin answering requests first.
  setTimeout(() => void tick(), 15_000).unref();
  log.info('scheduled jobs started', { jobs: Object.keys(jobs) });
  return async () => { if (timer) clearInterval(timer); timer = undefined; while (working) await new Promise(resolve => setTimeout(resolve, 100)); };
}
