/**
 * When a notification may go to a phone. Pure: what it is told in, a decision out.
 *
 * The rules, in the order they are applied:
 *  1. A category the person switched off is never sent.
 *  2. Nothing is pushed to someone who is in the app right now. It is in their list already.
 *  3. Only so many a day. Things addressed to you (a film sent, a reply, a message, your own reminder) are not
 *     capped. Reactions are, and so is everything Moodie plans on its own: one of those a day at most.
 *  4. A category someone keeps ignoring is sent less, then paused. Opening one, or reading it in the app, resets that.
 *  5. Nothing arrives during the person's quiet hours. It is held until they end. A reminder is the exception:
 *     the person chose its time.
 */
export type Category = 'direct' | 'reactions' | 'circle' | 'for_you' | 'return';
export type Kind = 'recommendation' | 'reply' | 'message' | 'reminder' | 'follow' | 'like' | 'comment'
  | 'circle_response' | 'question_answers' | 'path' | 'memory' | 'waiting' | 'start' | 'report_outcome' | 'announcement' | 'tonight';

export const categoryOf: Record<Kind, Category> = {
  recommendation: 'direct', reply: 'direct', message: 'direct', reminder: 'direct',
  follow: 'reactions', like: 'reactions', comment: 'reactions',
  circle_response: 'circle', question_answers: 'circle',
  path: 'for_you', memory: 'for_you',
  // What Moodie sends someone who has been away, or who has only just arrived.
  waiting: 'return', start: 'return',
  // What became of something the person reported. Addressed to them, and quiet.
  report_outcome: 'direct',
  // Something everyone is told by the people who run Moodie. Rare, and quiet.
  announcement: 'direct',
  // The person you sent a film to chose it for this evening, and chose to say so.
  tonight: 'direct',
};
export const categories: Category[] = ['direct', 'reactions', 'circle', 'for_you', 'return'];
/** Categories Moodie plans on its own, as opposed to ones another person's action causes. */
export const planned: Category[] = ['circle', 'for_you', 'return'];

export interface Sent { category: Category; at: number; engaged: boolean }
export interface Situation {
  now: number;
  /** The hour of the person's own day, 0 to 23. Null when their timezone is not known: quiet hours cannot apply. */
  localHour: number | null;
  quietStart: number;
  quietEnd: number;
  /** When they last used Moodie (ms), or null if never. */
  lastActive: number | null;
  /** Categories switched off. */
  off: Set<Category>;
  /** What was pushed to them before, newest first. `engaged` is whether they opened it or read it in the app. */
  history: Sent[];
}
export type Decision =
  | { action: 'send'; interruption: 'active' | 'passive'; relevance: number }
  | { action: 'hold'; until: number; reason: string }
  | { action: 'skip'; reason: string };

const HOUR = 3_600_000, DAY = 24 * HOUR;
export const caps = { reactionsPerDay: 3, plannedPerDay: 1, plannedPerWeek: 4, activeWindow: 2 * 60_000 };
/** How a category that keeps being ignored is slowed: after this many unanswered in a row, wait this long before the next. */
export const fatigue = [{ ignored: 3, wait: 3 * DAY }, { ignored: 5, wait: 14 * DAY }, { ignored: 7, wait: 60 * DAY }];

export const inQuietHours = (hour: number, start: number, end: number) => start === end ? false : start < end ? hour >= start && hour < end : hour >= start || hour < end;

/** How many of the most recent pushes in a category went unanswered, counting back from the newest. */
export function ignoredInARow(history: Sent[], category: Category) {
  let count = 0;
  for (const sent of history) { if (sent.category !== category) continue; if (sent.engaged) break; count++; }
  return count;
}
/** The pause a category is under, if any: ms until it may be sent again. */
export function fatiguePause(history: Sent[], category: Category, now: number) {
  const ignored = ignoredInARow(history, category), last = history.find(sent => sent.category === category);
  const rule = [...fatigue].reverse().find(step => ignored >= step.ignored);
  return rule && last ? Math.max(0, last.at + rule.wait - now) : 0;
}

export function decide(kind: Kind, category: Category, situation: Situation): Decision {
  const { now, history } = situation;
  if (situation.off.has(category)) return { action: 'skip', reason: 'switched off' };
  if (situation.lastActive !== null && now - situation.lastActive < caps.activeWindow) return { action: 'skip', reason: 'in the app' };
  const since = (span: number, among: Category[]) => history.filter(sent => among.includes(sent.category) && now - sent.at < span).length;
  if (category === 'reactions' && since(DAY, ['reactions']) >= caps.reactionsPerDay) return { action: 'skip', reason: 'enough for one day' };
  if (planned.includes(category)) {
    if (since(DAY, planned) >= caps.plannedPerDay) return { action: 'skip', reason: 'enough for one day' };
    if (since(7 * DAY, planned) >= caps.plannedPerWeek) return { action: 'skip', reason: 'enough for one week' };
  }
  if (category !== 'direct' && fatiguePause(history, category, now) > 0) return { action: 'skip', reason: 'not being opened' };
  if (kind !== 'reminder' && situation.localHour !== null && inQuietHours(situation.localHour, situation.quietStart, situation.quietEnd)) {
    const hours = (situation.quietEnd - situation.localHour + 24) % 24 || 24;
    // Held to the top of the hour quiet ends, measured from the start of this hour.
    return { action: 'hold', until: now - (now % HOUR) + hours * HOUR, reason: 'quiet hours' };
  }
  return { action: 'send', interruption: (category === 'direct' && kind !== 'report_outcome' && kind !== 'announcement') || kind === 'follow' || kind === 'comment' ? 'active' : 'passive',
    relevance: { direct: 1, reactions: 0.6, circle: 0.5, for_you: 0.4, return: 0.3 }[category] };
}

/**
 * Where someone is with Moodie, from what they have done. Decides what, if anything, Moodie plans for them.
 *  new: joined, nothing in the diary. starting: a little there, few connections. settled: using it.
 *  away: gone three days or more. gone: a month or more.
 */
export type Stage = 'new' | 'starting' | 'settled' | 'away' | 'gone';
export function stageOf(person: { now: number; joined: number; lastActive: number | null; diary: number; following: number }): Stage {
  const idle = person.now - (person.lastActive ?? person.joined);
  if (idle >= 30 * DAY) return 'gone';
  if (idle >= 3 * DAY) return 'away';
  if (person.diary === 0) return 'new';
  if (person.diary < 4 || person.following === 0) return 'starting';
  return 'settled';
}
/** Days away at which Moodie asks someone back, once each. After the last, it stops until they return on their own. */
export const returnMarks = [3, 7, 14, 30];
/** Whether another "come back" is due: how many were sent since they were last here decides which mark applies. */
export function returnDue(daysAway: number, sentSinceActive: number) {
  return sentSinceActive < returnMarks.length && daysAway >= returnMarks[sentSinceActive];
}
/** The hour Moodie aims planned notifications at: when the person usually opens it, kept inside the day. */
export const targetHour = (usual: number | null) => Math.min(21, Math.max(9, usual ?? 19));

/**
 * Count one more arrival in an hour of the person's day and say which hour they usually arrive in.
 * The usual hour is the middle of the busiest three-hour stretch, so 8:55 and 9:05 count together.
 * Counts are halved when one passes 40, so a habit that changes is noticed within weeks.
 */
export function noteHour(counts: number[] | null | undefined, hour: number) {
  let hours = Array.from({ length: 24 }, (_, i) => Math.max(0, Math.floor(Number(counts?.[i]) || 0)));
  hours[hour] += 1;
  if (hours[hour] > 40) hours = hours.map(n => Math.floor(n / 2));
  return { hours, usual: usualHour(hours) };
}
export function usualHour(hours: number[]) {
  let best: number | null = null, most = 0;
  for (let h = 0; h < 24; h++) {
    const around = hours[(h + 23) % 24] + hours[h] * 2 + hours[(h + 1) % 24];
    if (around > most) { most = around; best = h; }
  }
  return best;
}
