import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { useUser } from '../../contexts/UserContext';
import { useConfirm } from '../../hooks/useConfirm';
import { usePagedResource } from '../../hooks/usePagedResource';
import { apiError } from '../../services/apiClient';
import { OwnLink, linkService } from '../../services/linkService';
import { formatCalendarDate, imageUrl } from '../../utils/display';
import { Mark } from '../common/Mark';

const states: Record<OwnLink['state'], string> = { open: 'Open', taken_back: 'Taken back', expired: 'Expired' };
const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/** The links the person made: what each is for, what came of it, and a way to take it back. The address itself is not kept. */
export function OwnLinks() {
  const { user } = useUser();
  const confirm = useConfirm();
  const load = useCallback(async (_cursor: number | undefined, signal: AbortSignal) => ({ items: await linkService.list(signal), next: null }), []);
  const page = usePagedResource<OwnLink, number>(`${user?.id}:links`, load);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState('');
  const takeBack = async (link: OwnLink) => {
    if (busy) return;
    if (!(await confirm({ title: 'Take this link back?', body: `It will open nothing from now on. Anyone who already kept ${link.film.title} through it keeps it.`, action: 'Take it back' }))) return;
    setBusy(link.id); setError('');
    try { await linkService.revoke(link.id); page.updateItems(items => items.map(item => item.id === link.id ? { ...item, state: 'taken_back' } : item)); }
    catch (caught) { setError(apiError(caught)); }
    finally { setBusy(0); }
  };
  return <section aria-label="Links you made">
    {error && <p className="notice notice--error" role="alert">{error}</p>}
    {page.error && <p className="status" role="alert">{page.error} <button className="link" onClick={page.refresh} type="button">Retry</button></p>}
    {page.loading && !page.loaded && <p className="status status--loading" role="status">Loading links</p>}
    {page.loaded && !page.items.length && !page.error && <div className="empty"><Mark name="plane" /><p>No links yet. A link is how a film reaches someone who is not on Moodie.</p><Link className="btn btn--primary" to="/suggestions/new?link=1">Make a link</Link></div>}
    <ul className="list list--flush">{page.items.map(link => <li className="row" key={link.id}>
      <Link className="poster poster--sm" tabIndex={-1} to={`/movie/${link.film.id}`}>{imageUrl(link.film.poster_path, 'w154') && <img alt="" loading="lazy" src={imageUrl(link.film.poster_path, 'w154')!} />}</Link>
      <div className="row__main stack stack--tight">
        <p className="row__title"><Link to={`/movie/${link.film.id}`}>{link.film.title}</Link></p>
        <p className="note clamp clamp--2">{link.reason}</p>
        <p className="meta"><span className={link.state === 'open' ? 'strong' : undefined}>{states[link.state]}</span><span>{link.state === 'open' ? `until ${formatCalendarDate(link.expires_at, { month: 'short', day: 'numeric' })}` : `made ${formatCalendarDate(link.created_at, { month: 'short', day: 'numeric' })}`}</span>
          <span>{count(link.opened, 'reading', 'readings')}</span><span>{count(link.accepted, 'person kept it', 'people kept it')}</span></p>
        {link.state === 'open' && <div className="actions"><button className="btn btn--quiet btn--small" disabled={busy === link.id} onClick={() => void takeBack(link)} type="button">Take it back<span className="sr-only">: {link.film.title}</span></button></div>}
      </div>
    </li>)}</ul>
  </section>;
}
