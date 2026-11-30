import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { apiError } from '../services/apiClient';

export interface ResourcePage<T, Cursor, Meta = unknown> { items: T[]; next: Cursor | null; metadata?: Meta }
interface PageState<T, Cursor, Meta> extends ResourcePage<T, Cursor, Meta> {
  key: string; loading: boolean; error: string; loaded: boolean;
}

// What each list last showed, so going back to a page shows it at once while it is read again.
// Keys carry the account, and the whole store is emptied when the account changes.
type Kept = { items: unknown[]; next: unknown; metadata: unknown };
const kept = new Map<string, Kept>();
const KEEP = 120;
const keep = (key: string, value: Kept) => {
  kept.delete(key); kept.set(key, value);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value as string);
};
/** Forget every list. Called when the person signs in, out, or the session ends. */
export const forgetResources = () => kept.clear();
function recalled<T, Cursor, Meta>(key: string, remember = true): PageState<T, Cursor, Meta> {
  const found = !remember ? undefined : kept.get(key) as { items: T[]; next: Cursor | null; metadata?: Meta } | undefined;
  return found ? { key, items: found.items, next: found.next, metadata: found.metadata, loading: true, error: '', loaded: true }
    : { key, items: [], next: null, metadata: undefined, loading: true, error: '', loaded: false };
}

// Route/query/account identity belongs in key: a new key hides what was shown
// at once. `version` is for the same list read again (something it depends on
// changed): the first page is fetched afresh while the current one stays on
// screen, so a follow or a save never blanks the page. Callers memoize load.
// A key seen before in this visit shows what it last held while it is read again.
// Each request reads ONE page; neither initial loads nor refreshes drain an entire history.
export function usePagedResource<T extends { id: number | string }, Cursor extends string | number, Meta = unknown>(
  key: string,
  load: (cursor: Cursor | undefined, signal: AbortSignal) => Promise<ResourcePage<T, Cursor, Meta>>,
  version: string | number = 0,
  // A list that is deliberately frozen as first shown (so nothing moves under the person) must start from a fresh read.
  { remember = true }: { remember?: boolean } = {},
) {
  const [state, setState] = useState<PageState<T, Cursor, Meta>>(() => recalled(key, remember));
  const [revision, setRevision] = useState(0);
  const request = useRef<{ controller: AbortController; token: symbol } | null>(null);
  const currentKey = useRef(key);
  currentKey.current = key;

  const fetchPage = useCallback(async (cursor?: Cursor) => {
    request.current?.controller.abort();
    const pending = { controller: new AbortController(), token: Symbol() };
    request.current = pending;
    setState(previous => previous.key === key ? { ...previous, loading: true, error: '' } : recalled(key, remember));
    try {
      const page = await load(cursor, pending.controller.signal);
      if (pending.controller.signal.aborted || request.current !== pending || currentKey.current !== key) return;
      setState(previous => {
        const items = cursor === undefined ? page.items : [...new Map([...previous.items, ...page.items].map(item => [item.id, item])).values()];
        if (remember) keep(key, { items, next: page.next, metadata: page.metadata });
        return { key, items, metadata: page.metadata, next: page.next, loading: false, error: '', loaded: true };
      });
    } catch (error) {
      if (pending.controller.signal.aborted || request.current !== pending || currentKey.current !== key) return;
      const revoked = axios.isAxiosError(error) && [401, 403, 404, 410].includes(error.response?.status ?? 0);
      if (revoked) kept.delete(key);
      setState(previous => ({ ...previous, loading: false, error: apiError(error, 'This could not be loaded. Try again.'),
        ...(revoked ? { items: [], next: null, metadata: undefined, loaded: false } : {}) }));
    }
  }, [key, load, remember]);

  useEffect(() => {
    void fetchPage();
    return () => request.current?.controller.abort();
  }, [fetchPage, revision, version]);

  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const updateItems = useCallback((update: (items: T[]) => T[]) => {
    setState(previous => {
      if (previous.key !== key) return previous;
      const items = update(previous.items);
      if (previous.loaded && remember) keep(key, { items, next: previous.next, metadata: previous.metadata });
      return { ...previous, items };
    });
  }, [key, remember]);
  const loadMore = () => { if (!state.loading && state.key === key && state.next != null) void fetchPage(state.next); };
  // Hide the previous account/query synchronously, before the effect starts.
  return { ...(state.key === key ? state : recalled<T, Cursor, Meta>(key, remember)), refresh, loadMore, updateItems };
}
