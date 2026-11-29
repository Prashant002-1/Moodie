/**
 * Notifications on a person's phone, behind a port like email.
 *
 * Only the three moments that already have an email are pushed: someone sent
 * you a film, a reminder you set came due, someone told you how your pick
 * landed. Each comes from a person or from the person themselves; Moodie never
 * pushes a promotion or a nudge of its own. The same outbox row is used, read
 * again at delivery, so a block or a retracted reply stops it.
 */
import { createPrivateKey, sign } from 'crypto';
import http2 from 'http2';
import pool from '../config/database';
import type { EmailKind } from './emails';
import { NO_LONGER_APPLIES } from './mailer';
import { emailSource } from './outbox';

export type PushMessage = { token: string; environment: 'sandbox' | 'production'; title: string; body: string; thread: string; data: Record<string, string | number> };
export type PushResult = { status: 'sent' } | { status: 'skipped'; reason: string } | { status: 'gone' };
export interface Pusher {
  /** `gone` means the device no longer accepts notifications and should be forgotten. Throw when the provider failed. */
  send(message: PushMessage): Promise<PushResult>;
  close?(): void;
}
export const NO_PUSH_PROVIDER = 'no push provider connected';
export const NO_DEVICE = 'no device';
export const unconnectedPusher: Pusher = { send: async () => ({ status: 'skipped', reason: NO_PUSH_PROVIDER }) };

const enjoyed: Record<string, string> = { loved: 'Loved it', liked: 'Liked it', mixed: 'Mixed', not_for_me: 'Not for me' };
const clip = (text: string, length = 140) => { const flat = text.replace(/\s+/g, ' ').trim(); return flat.length > length ? `${flat.slice(0, length - 1).trimEnd()}…` : flat; };

/** What the notification says. The person and the film always lead; a reply marked as a spoiler keeps its words back. */
export function pushText(kind: EmailKind, data: { from: string; title: string; words?: string | null; enjoyment?: string | null; containsSpoilers?: boolean }) {
  const words = data.words ? clip(data.words) : '';
  if (kind === 'recommendation') return { title: `${data.from} thought of you`, body: words ? `${data.title}. ${words}` : data.title };
  if (kind === 'reminder') return { title: `You asked to be reminded: ${data.title}`, body: words ? `From ${data.from}. ${words}` : `From ${data.from}.` };
  const verdict = data.enjoyment ? enjoyed[data.enjoyment] ?? '' : '';
  return { title: `${data.from} told you how ${data.title} landed`, body: [verdict, data.containsSpoilers ? '' : words].filter(Boolean).join('. ') || 'Open to read their reply.' };
}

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
      const payload = JSON.stringify({ aps: { alert: { title: message.title, body: message.body }, sound: 'default', 'thread-id': message.thread }, ...message.data });
      const request = session(origins[message.environment]).request({
        ':method': 'POST', ':path': `/3/device/${message.token}`, authorization: `bearer ${bearer()}`,
        'apns-topic': config.bundleId, 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-collapse-id': message.thread, 'content-type': 'application/json',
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
 * Hand pending rows to the pusher, oldest first, one notification per device. Mirrors email delivery:
 * rows are claimed for ten minutes, read again, and skipped when they no longer apply.
 */
export async function deliverPendingPushes(pusher: Pusher = unconnectedPusher, limit = 100) {
  const claimed = await pool.query(`UPDATE notification_outbox SET push_claimed_at = CURRENT_TIMESTAMP
    WHERE id IN (SELECT id FROM notification_outbox WHERE push_status = 'pending'
      AND (push_claimed_at IS NULL OR push_claimed_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes') ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
    RETURNING id, kind, suggestion_id`, [limit]);
  const counts = { sent: 0, skipped: 0, failed: 0 };
  for (const row of [...claimed.rows].sort((a, b) => Number(a.id) - Number(b.id))) {
    let status: keyof typeof counts = 'skipped', reason: string | null = null;
    try {
      const live = (await pool.query(`SELECT x.recipient_id, x.data FROM (${emailSource(row.kind, 'push')} AND s.id = $1) x`, [row.suggestion_id])).rows[0];
      if (!live) reason = NO_LONGER_APPLIES;
      else {
        const devices = await pool.query<{ token: string; environment: 'sandbox' | 'production' }>('SELECT token, environment FROM push_devices WHERE user_id = $1 ORDER BY seen_at DESC LIMIT 10', [live.recipient_id]);
        if (!devices.rowCount) reason = NO_DEVICE;
        for (const device of devices.rows) {
          const result = await pusher.send({ ...device, ...pushText(row.kind, live.data), thread: `suggestion-${row.suggestion_id}`, data: { kind: row.kind, suggestionId: Number(row.suggestion_id) } });
          if (result.status === 'sent') status = 'sent';
          else if (result.status === 'gone') { await pool.query('DELETE FROM push_devices WHERE token = $1', [device.token]); reason ??= NO_DEVICE; }
          else reason ??= result.reason;
        }
      }
    } catch (error) { status = 'failed'; reason = String((error as Error)?.message ?? error).slice(0, 500); }
    await pool.query(`UPDATE notification_outbox SET push_status = $2::text, push_error = $3, push_claimed_at = NULL,
      push_sent_at = CASE WHEN $2::text = 'sent' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = $1`, [row.id, status, status === 'sent' ? null : reason]);
    counts[status]++;
  }
  return counts;
}
