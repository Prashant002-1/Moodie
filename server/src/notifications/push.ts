/**
 * Notifications on a person's phone, behind a port like email.
 *
 * What is sent comes from the notifications table (see center.ts), and whether and when it is sent is the
 * policy's decision (policy.ts): a category switched off, the person being in the app, a daily cap, something
 * they keep ignoring, or quiet hours each stop or delay it. Every notification is made of something real:
 * a person, a film, or something the person asked for.
 */
import { createPrivateKey, sign } from 'crypto';
import http2 from 'http2';
import pool from '../config/database';
import { rendered, unread } from './center';
import { NO_LONGER_APPLIES } from './mailer';
import { situationFor } from './planner';
import { Category, Kind, decide } from './policy';

export type PushMessage = {
  token: string; environment: 'sandbox' | 'production'; title: string; body: string;
  /** Notifications about the same thing share a thread, so the phone groups them and a newer one replaces an older. */
  thread: string;
  /** Carried to the app untouched: which notification this is and where it leads. */
  data: Record<string, unknown>;
  /** The number on the app's icon: how much is unread. */
  badge?: number;
  /** active lights the screen. passive goes to the list quietly. */
  interruption?: 'active' | 'passive';
  /** 0 to 1. The system uses it to order a summary. */
  relevance?: number;
};
export type PushResult = { status: 'sent' } | { status: 'skipped'; reason: string } | { status: 'gone' };
export interface Pusher {
  /** `gone` means the device no longer accepts notifications and should be forgotten. Throw when the provider failed. */
  send(message: PushMessage): Promise<PushResult>;
  close?(): void;
}
export const NO_PUSH_PROVIDER = 'no push provider connected';
export const NO_DEVICE = 'no device';
export const unconnectedPusher: Pusher = { send: async () => ({ status: 'skipped', reason: NO_PUSH_PROVIDER }) };

export interface ApnsConfig { key: string; keyId: string; teamId: string; bundleId: string; origins?: { sandbox: string; production: string } }

/** Apple Push Notification service over HTTP/2 with a provider token. Nothing is sent unless every setting is present. */
export function apnsPusher(config: ApnsConfig): Pusher {
  const origins = config.origins ?? { sandbox: 'https://api.sandbox.push.apple.com', production: 'https://api.push.apple.com' };
  const key = createPrivateKey(config.key.replace(/\\n/g, '\n'));
  let token: { value: string; at: number } | undefined;
  const bearer = () => {
    // Apple accepts a provider token for an hour and refuses ones refreshed more often than every twenty minutes.
    if (token && Date.now() - token.at < 45 * 60_000) return token.value;
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const head = `${part({ alg: 'ES256', kid: config.keyId })}.${part({ iss: config.teamId, iat: Math.floor(Date.now() / 1000) })}`;
    const value = `${head}.${sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
    token = { value, at: Date.now() };
    return value;
  };
  const sessions = new Map<string, http2.ClientHttp2Session>();
  const session = (origin: string) => {
    const held = sessions.get(origin);
    if (held && !held.closed && !held.destroyed) return held;
    const made = http2.connect(origin);
    made.on('error', () => sessions.delete(origin));
    sessions.set(origin, made);
    return made;
  };
  return {
    send: message => new Promise<PushResult>((resolve, reject) => {
      const quiet = message.interruption === 'passive';
      const payload = JSON.stringify({ aps: { alert: { title: message.title, body: message.body }, ...(quiet ? {} : { sound: 'default' }), 'thread-id': message.thread,
        ...(message.badge === undefined ? {} : { badge: message.badge }), 'interruption-level': message.interruption ?? 'active',
        ...(message.relevance === undefined ? {} : { 'relevance-score': message.relevance }) }, moodie: message.data });
      const request = session(origins[message.environment]).request({
        ':method': 'POST', ':path': `/3/device/${message.token}`, authorization: `bearer ${bearer()}`,
        // A quiet notification is sent at the lower priority, which lets the phone deliver it when it is awake anyway.
        'apns-topic': config.bundleId, 'apns-push-type': 'alert', 'apns-priority': quiet ? '5' : '10', 'apns-collapse-id': message.thread,
        'apns-expiration': String(Math.floor(Date.now() / 1000) + 86_400), 'content-type': 'application/json',
      });
      let status = 0, text = '';
      request.setTimeout(15_000, () => request.close(http2.constants.NGHTTP2_CANCEL));
      request.on('response', headers => { status = Number(headers[':status']); });
      request.on('data', chunk => { text += chunk; });
      request.on('error', reject);
      request.on('end', () => {
        if (status === 200) return resolve({ status: 'sent' });
        let reason = ''; try { reason = JSON.parse(text).reason ?? ''; } catch { /* no body */ }
        if (status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered' || reason === 'DeviceTokenNotForTopic') return resolve({ status: 'gone' });
        reject(new Error(`APNs ${status}${reason ? ` ${reason}` : ''}`));
      });
      request.end(payload);
    }),
    close: () => { for (const open of sessions.values()) open.close(); sessions.clear(); },
  };
}

/** The pusher for this deployment: Apple's when all four settings are present, otherwise one that sends nothing. */
export function configuredPusher(source: NodeJS.ProcessEnv = process.env): Pusher {
  const { APNS_KEY: key, APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId, APNS_BUNDLE_ID: bundleId } = source;
  return key && keyId && teamId && bundleId ? apnsPusher({ key, keyId, teamId, bundleId }) : unconnectedPusher;
}

/**
 * Send what is due to people's phones, oldest first. Each notification is read again and put to the policy:
 * it is sent, held until quiet hours end, or skipped with the reason recorded. A row is claimed for ten minutes
 * first, so two runs at once never send the same thing twice.
 */
export async function deliverNotifications(pusher: Pusher = unconnectedPusher, now = new Date(), limit = 200) {
  const claimed = await pool.query(`UPDATE notifications SET push_claimed_at = CURRENT_TIMESTAMP
    WHERE id IN (SELECT id FROM notifications WHERE push_state IN ('pending', 'held') AND (push_after IS NULL OR push_after <= $2)
      AND (push_claimed_at IS NULL OR push_claimed_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes') ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
    RETURNING id, user_id, kind, category, read_at`, [limit, now]);
  const counts = { sent: 0, held: 0, skipped: 0, failed: 0 };
  for (const row of [...claimed.rows].sort((a, b) => Number(a.id) - Number(b.id))) {
    let state: keyof typeof counts = 'skipped', reason: string | null = null, after: Date | null = null;
    try {
      const userId = Number(row.user_id);
      const user = (await pool.query('SELECT push_notifications FROM users WHERE id = $1', [userId])).rows[0];
      const devices = await pool.query<{ token: string; environment: 'sandbox' | 'production' }>('SELECT token, environment FROM push_devices WHERE user_id = $1 ORDER BY seen_at DESC LIMIT 10', [userId]);
      const said = await rendered(Number(row.id));
      if (!said) reason = NO_LONGER_APPLIES;
      else if (row.read_at) reason = 'already read';
      else if (!user?.push_notifications) reason = 'notifications off';
      else if (!devices.rowCount) reason = NO_DEVICE;
      else {
        const decision = decide(row.kind as Kind, row.category as Category, await situationFor(userId, now));
        if (decision.action === 'skip') reason = decision.reason;
        else if (decision.action === 'hold') { state = 'held'; reason = decision.reason; after = new Date(decision.until); }
        else {
          const badge = await unread(userId);
          for (const device of devices.rows) {
            const result = await pusher.send({ ...device, title: said.title, body: said.body, thread: `moodie-${row.id}`, badge,
              interruption: decision.interruption, relevance: decision.relevance, data: { id: Number(row.id), kind: row.kind, link: said.link,
                // Enough to open the film's page without asking the server first.
                ...(said.row.film_id ? { film: { id: Number(said.row.film_id), title: said.row.film, poster_path: said.row.poster_path } } : {}) } });
            if (result.status === 'sent') state = 'sent';
            else if (result.status === 'gone') { await pool.query('DELETE FROM push_devices WHERE token = $1', [device.token]); reason ??= NO_DEVICE; }
            else reason ??= result.reason;
          }
        }
      }
    } catch (error) { state = 'failed'; reason = String((error as Error)?.message ?? error).slice(0, 500); }
    await pool.query(`UPDATE notifications SET push_state = $2::text, push_reason = $3, push_after = $4, push_claimed_at = NULL,
      push_sent_at = CASE WHEN $2::text = 'sent' THEN $5::timestamp ELSE push_sent_at END WHERE id = $1`, [row.id, state, state === 'sent' ? null : reason, after, now]);
    counts[state]++;
  }
  return counts;
}
