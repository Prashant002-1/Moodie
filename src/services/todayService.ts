import apiClient from './apiClient';
import type { components } from '../types/generated/today';

type Schema = components['schemas'];
export type Today = Schema['Today'];
export type Daily = Schema['DailyWithPrevious'];
export type DailyGroup = Schema['DailyGroup'];
export type Memory = Schema['Memory'];
export type Tonight = Schema['Tonight'];
export type TonightCandidate = Schema['TonightCandidate'];
export type TonightPick = Schema['TonightPick'];
export type AppNotification = Schema['Notification'];
export type NotificationLink = Schema['NotificationLink'];
export type NotificationList = Schema['NotificationList'];
export type NotificationPreferences = Schema['NotificationPreferences'];
export type NotificationCategory = NotificationPreferences['categories'][number]['key'];
export type Enjoyment = 'loved' | 'liked' | 'mixed' | 'not_for_me';

/** The person's own calendar day. The question, the memory and tonight's film all turn over at their midnight, not the server's. */
export const localDay = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
export const dayBefore = (day: string) => { const [y, m, d] = day.split('-').map(Number); return localDay(new Date(y, m - 1, d - 1, 12)); };

/** Where a notification leads, as a path in this app. */
export function pathFor(link: NotificationLink): string {
  switch (link.kind) {
    case 'suggestion': return `/suggestions/${link.id}`;
    case 'response': return `/response/${link.id}`;
    case 'member': return `/member/${encodeURIComponent(link.username ?? '')}`;
    case 'daily': return '/daily';
    case 'film': return `/movie/${link.id}`;
    case 'suggestions': return '/suggestions';
    case 'starter': return '/recommendations';
    default: return '/feed';
  }
}

/** What there is to come back for: today's question, tonight's film, a memory, and the notification list. */
export const todayService = {
  async today(signal?: AbortSignal): Promise<Today> { return (await apiClient.get('/today', { params: { day: localDay() }, signal })).data; },
  async daily(day = localDay(), signal?: AbortSignal): Promise<Daily> { return (await apiClient.get('/daily', { params: { day }, signal })).data; },
  async answer(movieId: number, enjoyment?: Enjoyment | null, day = localDay()): Promise<void> { await apiClient.put('/daily/answer', { day, movieId, enjoyment: enjoyment ?? null }); },
  async clearAnswer(day = localDay()): Promise<void> { await apiClient.delete('/daily/answer', { params: { day } }); },

  /** `within` is how many minutes the person has: films known to run longer are left out. */
  async tonight(signal?: AbortSignal, within?: number): Promise<Tonight> { return (await apiClient.get('/tonight', { params: { day: localDay(), ...(within ? { within } : {}) }, signal })).data; },
  async choose(input: { movieId: number; suggestionId?: number | null; tell?: boolean }): Promise<Tonight> {
    return (await apiClient.put('/tonight/pick', { day: localDay(), movieId: input.movieId, suggestionId: input.suggestionId ?? null, tell: input.tell ?? false })).data;
  },
  async unchoose(day = localDay()): Promise<Tonight> { return (await apiClient.delete('/tonight/pick', { params: { day, today: localDay() } })).data; },

  async notifications(before?: number, signal?: AbortSignal): Promise<NotificationList> {
    return (await apiClient.get('/notifications', { params: { limit: 30, before }, signal })).data;
  },
  async markRead(ids?: number[]): Promise<number> { return (await apiClient.post('/notifications/read', ids ? { ids } : {})).data.unread; },
  async opened(id: number): Promise<number> { return (await apiClient.post(`/notifications/${id}/opened`)).data.unread; },
  async preferences(signal?: AbortSignal): Promise<NotificationPreferences> { return (await apiClient.get('/notifications/preferences', { signal })).data; },
  async setPreferences(change: { categories?: Partial<Record<NotificationCategory, boolean>>; quiet?: { start: number; end: number }; timezone?: string }): Promise<NotificationPreferences> {
    return (await apiClient.patch('/notifications/preferences', change)).data;
  },
};
