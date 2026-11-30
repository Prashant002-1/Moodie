/**
 * Telling the person who runs Moodie that something needs them: a report, a failed job, the server failing requests.
 *
 * Sent to the address in ALERT_WEBHOOK_URL (a Slack or Discord incoming webhook works as it is). With no address,
 * nothing is sent and the same lines are still in the log. An alert says what kind of thing happened and where to
 * look. It never carries what a person wrote, a name or an email address.
 */
import { inBackground } from './background';
import { log } from './log';

type Kind = 'report' | 'job' | 'errors' | 'feedback';
/** The same kind of alert at most this often; what happened in between is counted and said in the next one. */
const QUIET_FOR = 5 * 60_000;
const last = new Map<Kind, { at: number; held: number }>();

export type Sender = (url: string, body: { text: string; content: string }) => Promise<void>;
const post: Sender = async (url, body) => {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Alert webhook answered ${response.status}`);
};
let send = post;
/** For tests: capture alerts instead of sending them. */
export const useSender = (sender?: Sender) => { send = sender ?? post; last.clear(); };

export function alert(kind: Kind, text: string, now = Date.now()) {
  log.warn(`alert: ${text}`, { alert: kind });
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return;
  const seen = last.get(kind);
  if (seen && now - seen.at < QUIET_FOR) { seen.held += 1; return; }
  const more = seen?.held ? ` (and ${seen.held} more of the same kind since the last alert)` : '';
  last.set(kind, { at: now, held: 0 });
  const line = `Moodie: ${text}${more}`;
  inBackground(send(url, { text: line, content: line }).catch(error => log.warn('alert could not be sent', { error: (error as Error).message })));
}
