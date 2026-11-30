import { useCallback, useEffect, useRef } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/common/Avatar';
import { Mark } from '../components/common/Mark';
import { useToday } from '../contexts/TodayContext';
import { useUser } from '../contexts/UserContext';
import { usePagedResource } from '../hooks/usePagedResource';
import { usePageTitle } from '../hooks/usePageTitle';
import { AppNotification, pathFor, todayService } from '../services/todayService';
import { usage } from '../services/usage';
import { imageUrl } from '../utils/display';

const units: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3600], ['minute', 60]];
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
/** "3 hours ago", in the reader's language. */
function ago(iso: string, now = Date.now()) {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  for (const [unit, size] of units) if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  return 'just now';
}

/** Everything Moodie has told the person, newest first: the same list a phone would be sent, whether or not one was. */
export default function Notifications() {
  const { user } = useUser();
  const { unread, setUnread } = useToday();
  const navigate = useNavigate();
  usePageTitle('Notifications');
  const load = useCallback(async (before: number | undefined, signal: AbortSignal) => {
    const page = await todayService.notifications(before, signal);
    return { items: page.notifications, next: page.next, metadata: page.unread };
  }, []);
  const page = usePagedResource<AppNotification, number, number>(`${user?.id}:notifications`, load);
  useEffect(() => { if (page.metadata !== undefined && !page.loading) setUnread(page.metadata); }, [page.metadata, page.loading, setUnread]);
  const logged = useRef(false);
  useEffect(() => { if (!logged.current) { logged.current = true; usage.log('notification_list_opened', { unread: Math.min(999, unread) }); } }, [unread]);

  const open = (item: AppNotification) => {
    page.updateItems(items => items.map(other => other.id === item.id ? { ...other, read: true } : other));
    // Coming in through a notification is what tells Moodie it was worth sending. A failure costs only the mark.
    todayService.opened(item.id).then(setUnread).catch(() => undefined);
    navigate(pathFor(item.link));
  };
  const readAll = async () => {
    try { setUnread(await todayService.markRead()); page.updateItems(items => items.map(item => ({ ...item, read: true }))); }
    catch { /* The list stays as it is; the next read will say what is still new. */ }
  };
  const anyUnread = page.items.some(item => !item.read);
  return <div className="page page--narrow">
    <header className="page__head page__head--bar"><h1>Notifications</h1>
      <div className="actions actions--tight">{anyUnread && <button className="btn btn--quiet btn--small" onClick={() => void readAll()} type="button">Mark all read</button>}<Link aria-label="Notification settings" className="btn btn--icon" to="/account?view=notifications"><SlidersHorizontal aria-hidden="true" size={18} strokeWidth={2} /></Link></div>
    </header>
    {page.error && <p className="notice notice--error" role="alert">{page.error} <button className="link" onClick={page.refresh} type="button">Try again</button></p>}
    {!page.loaded && !page.error && <ul aria-hidden="true" className="list list--flush">{[0, 1, 2, 3, 4].map(index => <li className="notification" key={index}><span className="avatar skeleton" /><span className="notification__main"><span className="skeleton skeleton--line" style={{ width: '60%' }} /><span className="skeleton skeleton--line" /></span></li>)}</ul>}
    <ul className="list list--flush">{page.items.map(item => <li key={item.id}>
      <button aria-label={[item.read ? '' : 'Unread.', `${item.title}.`, item.body].filter(Boolean).join(' ')} className="notification" data-unread={!item.read || undefined} onClick={() => open(item)} type="button">
        {/* Unread is said with a mark and with weight, never with colour alone. */}
        <span aria-hidden="true" className="notification__dot" />
        {item.actor ? <Avatar to={null} username={item.actor.username} /> : item.film ? <span className="poster poster--xs">{imageUrl(item.film.poster_path, 'w154') && <img alt="" loading="lazy" src={imageUrl(item.film.poster_path, 'w154')!} />}</span> : <span aria-hidden="true" className="avatar notification__moodie">M</span>}
        <span className="notification__main"><span className="notification__title">{item.title}</span>{item.body && <span className="notification__body clamp clamp--3">{item.body}</span>}<time className="notification__when" dateTime={item.created_at}>{ago(item.created_at)}</time></span>
        {item.actor && item.film && <span className="poster poster--xs">{imageUrl(item.film.poster_path, 'w154') && <img alt="" loading="lazy" src={imageUrl(item.film.poster_path, 'w154')!} />}</span>}
      </button>
    </li>)}</ul>
    {page.loaded && !page.items.length && !page.error && <div className="empty"><Mark name="ticket" /><p>Nothing yet. When someone sends you a film, replies, follows you or likes what you wrote, it appears here.</p></div>}
    <div className="actions" style={{ marginTop: 'var(--m-space-5)' }}>
      {page.next !== null && <button className="btn btn--secondary" disabled={page.loading} onClick={page.loadMore} type="button">Earlier</button>}
      <Link className="btn btn--quiet" to="/activity">Everything from your circle</Link>
    </div>
  </div>;
}
