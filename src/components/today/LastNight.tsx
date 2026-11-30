import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useToday } from '../../contexts/TodayContext';
import { apiError } from '../../services/apiClient';
import { Tonight, TonightPick, todayService } from '../../services/todayService';
import { usage } from '../../services/usage';
import { imageUrl } from '../../utils/display';

/** The film chosen on an earlier evening that has not been written about: asked once a day, and easy to dismiss. */
export function LastNight({ last, onChange }: { last: TonightPick; onChange?: (hand: Tonight) => void }) {
  const { refresh } = useToday();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const poster = imageUrl(last.film.poster_path, 'w154');
  const dismiss = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try { const hand = await todayService.unchoose(last.day); usage.log('tonight_acted', { action: 'cleared', source: 'none' }); onChange?.(hand); refresh(); }
    catch (caught) { setError(apiError(caught)); }
    finally { setBusy(false); }
  };
  return <section aria-label="The film you chose" className="lastnight">
    <Link className="poster poster--sm" tabIndex={-1} to={`/movie/${last.film.id}`}>{poster && <img alt="" src={poster} />}</Link>
    <div className="lastnight__main">
      <p className="label">You chose</p>
      <p className="lastnight__title"><Link to={`/movie/${last.film.id}`}>{last.film.title}</Link></p>
      <p className="byline">How did it land{last.person && last.can_tell ? <>? {last.person.username} would like to know.</> : '?'}</p>
      <div className="actions">
        <Link className="btn btn--primary btn--small" onClick={() => usage.log('tonight_acted', { action: 'logged', source: last.can_tell ? 'friend' : last.person ? 'found' : 'none' })} to={`/log?movieId=${last.film.id}${last.suggestion_id ? `&suggestionId=${last.suggestion_id}` : ''}`}>Write about it</Link>
        <button className="btn btn--quiet btn--small" disabled={busy} onClick={() => void dismiss()} type="button">I didn’t watch it</button>
      </div>
      {error && <p className="error t-caption" role="alert">{error}</p>}
    </div>
  </section>;
}
