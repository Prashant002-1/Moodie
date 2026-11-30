import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Today, todayService } from '../services/todayService';
import { usage } from '../services/usage';
import { useUser } from './UserContext';

interface TodayContextType {
  today: Today | null;
  error: boolean;
  /** How many notifications have not been read. Shown on the bell. */
  unread: number;
  setUnread: (count: number) => void;
  /** Read today again: after answering the question, choosing tonight's film, or coming back to the window. */
  refresh: () => void;
}
const TodayContext = createContext<TodayContextType>({ today: null, error: false, unread: 0, setUnread: () => undefined, refresh: () => undefined });
// eslint-disable-next-line react-refresh/only-export-components
export const useToday = () => useContext(TodayContext);

/** One read of what there is to come back for, shared by Home and the bell. Nothing here counts days. */
export const TodayProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useUser();
  const userId = user?.id;
  const [state, setState] = useState<{ owner?: number; today: Today | null; error: boolean; unread: number }>({ today: null, error: false, unread: 0 });
  const [revision, setRevision] = useState(0);
  const last = useRef(0);
  useEffect(() => { usage.allow(user?.usage_analytics === 'on'); }, [user?.usage_analytics]);
  useEffect(() => {
    if (userId === undefined) { setState({ today: null, error: false, unread: 0 }); return; }
    const controller = new AbortController();
    last.current = Date.now();
    todayService.today(controller.signal)
      .then(today => setState({ owner: userId, today, error: false, unread: today.notifications.unread }))
      .catch(() => { if (!controller.signal.aborted) setState(previous => previous.owner === userId ? { ...previous, error: true } : { owner: userId, today: null, error: true, unread: 0 }); });
    return () => controller.abort();
  }, [userId, revision]);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  // Coming back to the window after a while reads it again: a new day may have begun.
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last.current > 5 * 60_000) refresh(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [refresh]);
  const setUnread = useCallback((unread: number) => setState(previous => ({ ...previous, unread })), []);
  const mine = state.owner === userId;
  return <TodayContext.Provider value={{ today: mine ? state.today : null, error: mine && state.error, unread: mine ? state.unread : 0, setUnread, refresh }}>{children}</TodayContext.Provider>;
};
