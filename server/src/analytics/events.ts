/**
 * What the app may tell the server about how it is used, for people who agreed to that.
 *
 * The list is closed. A name or a property that is not written here is dropped, so an older or a
 * mistaken client cannot widen what is collected. No event carries words a person wrote, a film,
 * another person, a location or anything that identifies the device.
 *
 * Names are an object and what happened to it, in the past tense. An event is never renamed or
 * given a new meaning: a changed event gets a new name and the old one is retired.
 */
import { Request } from 'express';
import { z } from 'zod';
import pool from '../config/database';

const surface = z.enum(['home', 'list', 'film', 'member', 'notification', 'search', 'after_response']);
const reason = z.enum(['shared', 'landed', 'following', 'friend', 'returned', 'none']);
const position = z.number().int().min(0).max(50);

export const definitions = {
  app_opened: z.object({ source: z.enum(['icon', 'notification', 'link']) }).strict(),
  screen_viewed: z.object({ screen: z.enum(['home', 'diary', 'people', 'activity', 'notifications', 'film', 'member', 'search', 'recommendations', 'suggestions', 'daily', 'start', 'send', 'respond', 'account', 'tonight']) }).strict(),
  path_shown: z.object({ surface, reason, position }).strict(),
  path_acted: z.object({ action: z.enum(['opened', 'saved', 'seen', 'set_aside', 'offered_again']), surface, reason, position: position.optional() }).strict(),
  introduction_acted: z.object({ action: z.enum(['opened', 'followed']), reason: z.enum(['shared', 'mutual', 'follows_you', 'none']) }).strict(),
  recipient_chosen: z.object({ suggested: z.boolean(), position: position.optional() }).strict(),
  daily_opened: z.object({ source: z.enum(['home', 'notification', 'reminder']), answered: z.boolean() }).strict(),
  notification_permission_answered: z.object({ asked_after: z.enum(['recommendation', 'daily', 'settings']), result: z.enum(['granted', 'provisional', 'denied']) }).strict(),
  notification_list_opened: z.object({ unread: z.number().int().min(0).max(999) }).strict(),
  composer_left: z.object({ kind: z.enum(['response', 'recommendation']), step: z.enum(['film', 'feelings', 'words', 'recipient', 'reason']) }).strict(),
  tonight_acted: z.object({ action: z.enum(['chose', 'passed', 'told', 'cleared', 'logged']), source: z.enum(['friend', 'found', 'people', 'saved', 'none']), position: position.optional() }).strict(),
  search_done: z.object({ kind: z.enum(['films', 'people', 'feelings']), found: z.boolean() }).strict(),
} as const;
export type EventName = keyof typeof definitions;
export const eventNames = Object.keys(definitions) as EventName[];

export type Platform = 'ios' | 'web' | 'other';
/** Which app is calling, from the header the apps send. Nothing about the device is read. */
export function clientOf(req: Request): { platform: Platform; version: string | null } {
  const match = /^(ios|web)(?:\/([0-9A-Za-z.+-]{1,24}))?$/.exec(String(req.headers['x-moodie-client'] ?? '').trim());
  if (match) return { platform: match[1] as Platform, version: match[2] ?? null };
  return { platform: /Mozilla\//.test(String(req.headers['user-agent'] ?? '')) ? 'web' : 'other', version: null };
}

const WEEK = 7 * 86_400_000;
export const batchSchema = z.object({
  /** Made up by the app each time it starts and kept only in memory. Groups one sitting; says nothing about the device. */
  session: z.string().regex(/^[A-Za-z0-9_-]{8,40}$/).optional(),
  events: z.array(z.object({ id: z.string().uuid(), name: z.string().max(60), at: z.string().datetime({ offset: true }), properties: z.record(z.unknown()).optional() })).min(1).max(50),
});

/**
 * Store a batch from someone who agreed. Returns how many were kept. A repeat of an event already
 * stored (the app retried) is counted as kept and stored once.
 */
export async function record(userId: number, batch: z.infer<typeof batchSchema>, client: { platform: Platform; version: string | null }, now = new Date()) {
  let accepted = 0;
  for (const event of batch.events) {
    const shape = definitions[event.name as EventName];
    const properties = shape?.safeParse(event.properties ?? {});
    if (!properties?.success) continue;
    // A phone can hold events for a while before it sends them. One from the future, or more than a week old, is not believed.
    const at = new Date(event.at).getTime();
    if (at > now.getTime() + 5 * 60_000 || at < now.getTime() - WEEK) continue;
    await pool.query(`INSERT INTO usage_events(user_id, client_id, name, properties, platform, app_version, session_id, occurred_at)
      VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8) ON CONFLICT (user_id, client_id) DO NOTHING`,
    [userId, event.id, event.name, JSON.stringify(properties.data), client.platform, client.version, batch.session ?? null, new Date(at)]);
    accepted++;
  }
  return accepted;
}

export type Choice = 'unset' | 'on' | 'off';
/** Record the person's choice. Saying no also deletes what was held for measuring. */
export async function choose(userId: number, choice: 'on' | 'off') {
  await pool.transaction(async client => {
    await client.query('UPDATE users SET usage_analytics = $2, usage_analytics_at = CURRENT_TIMESTAMP WHERE id = $1', [userId, choice]);
    if (choice === 'off') {
      await client.query('DELETE FROM usage_events WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM active_days WHERE user_id = $1', [userId]);
    }
  });
}
