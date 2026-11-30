import apiClient from './apiClient';
import type { components } from '../types/generated/suggestions';
import type { FilmSuggestion } from '../types/suggestion';

type Schema = components['schemas'];
export type NewLink = Schema['NewLink'];
export type OwnLink = Schema['OwnLink'];
export type OpenLink = Schema['OpenLink'];

/** A recommendation as a link: for someone who is not on Moodie yet. */
export const linkService = {
  async create(movieId: number, reason: string): Promise<NewLink> { return (await apiClient.post('/links', { movieId, reason })).data.link; },
  async list(signal?: AbortSignal): Promise<OwnLink[]> { return (await apiClient.get('/links', { signal })).data.links; },
  async revoke(id: number): Promise<void> { await apiClient.delete(`/links/${id}`); },
  async read(token: string, signal?: AbortSignal): Promise<OpenLink> { return (await apiClient.get(`/links/open/${encodeURIComponent(token)}`, { signal })).data; },
  async accept(token: string): Promise<FilmSuggestion> { return (await apiClient.post(`/links/open/${encodeURIComponent(token)}/accept`)).data.suggestion; },
};
/** The whole address of a link, to hand to someone. */
export const linkAddress = (path: string) => `${window.location.origin}${path}`;
