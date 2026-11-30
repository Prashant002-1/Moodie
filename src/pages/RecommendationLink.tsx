import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Avatar } from '../components/common/Avatar';
import { Mark } from '../components/common/Mark';
import { useUser } from '../contexts/UserContext';
import { usePageTitle } from '../hooks/usePageTitle';
import { useResource } from '../hooks/useResource';
import { apiError } from '../services/apiClient';
import { linkService } from '../services/linkService';
import { imageUrl, releaseYear } from '../utils/display';
import { personHue } from '../utils/person';

const length = (minutes: number | null) => !minutes ? '' : minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;

/**
 * A recommendation opened from a link, by someone who may never have heard of Moodie:
 * who chose the film, the film, and why. Joining keeps it and gives the reply somewhere to go.
 */
export default function RecommendationLink() {
  const { token = '' } = useParams();
  const { user, loading: checking } = useUser();
  const navigate = useNavigate();
  const load = useCallback((signal: AbortSignal) => linkService.read(token, signal), [token]);
  const found = useResource(`${user?.id ?? 'guest'}:link:${token}`, load, 0, { remember: false });
  const link = found.data;
  usePageTitle(link ? `${link.sender.username} recommends ${link.film.title}` : 'A recommendation');
  // A link is for the person it was given to, not for a search engine.
  useEffect(() => {
    const tag = Object.assign(document.createElement('meta'), { name: 'robots', content: 'noindex, nofollow' });
    document.head.append(tag);
    return () => tag.remove();
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const keep = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try { const kept = await linkService.accept(token); navigate(`/suggestions/${kept.id}`, { replace: true }); }
    catch (caught) { setError(apiError(caught, 'That could not be saved. Try again.')); setBusy(false); }
  };
  const here = { from: `/r/${token}` };
  // Someone who joined from this page joined to keep this film: when they come back signed in, it is kept
  // without asking twice. The note lives for this browser tab only.
  const intent = `moodie:keep:${token}`;
  const joining = () => { try { sessionStorage.setItem(intent, '1'); } catch { /* They can still press Keep it. */ } };
  const ready = Boolean(user && link && !link.yours && !link.suggestion_id);
  useEffect(() => {
    if (!ready) return;
    let wanted = false;
    try { wanted = sessionStorage.getItem(intent) === '1'; sessionStorage.removeItem(intent); } catch { /* No note, no automatic keep. */ }
    if (wanted) void keep();
    // Runs once when the page is ready; `keep` reads the current token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, intent]);

  if (found.error && !link) return <div className="page page--narrow"><div className="empty"><Mark name="ticket" /><h1 className="t-title2">This link opens nothing now</h1><p>{found.error}</p><Link className="btn btn--secondary" to={user ? '/feed' : '/'}>{user ? 'Home' : 'What Moodie is'}</Link></div></div>;
  if (!link) return <div aria-busy="true" className="page page--narrow"><p className="skeleton skeleton--line" style={{ width: '40%' }} /><p className="skeleton skeleton--title" /><p className="skeleton skeleton--line" /><p className="skeleton skeleton--line" style={{ width: '70%' }} /><p className="sr-only" role="status">Loading</p></div>;

  const { film, sender } = link;
  const poster = imageUrl(film.poster_path, 'w342'), still = imageUrl(film.backdrop_path, 'w1280');
  const meta = [film.release_date && releaseYear(film.release_date), length(film.runtime)].filter(Boolean).join(' · ');
  return <>
    <section className="band">
      {still && <span aria-hidden="true" className="hero__still"><img alt="" src={still} /></span>}
      <div className={still ? 'box box--narrow hero hero--still' : 'box box--narrow hero'}>
        <span className="poster poster--xl hero__poster">{poster && <img alt={`Poster for ${film.title}`} src={poster} />}</span>
        <div className="hero__main"><div className="hero__head">
          <p className="byline shared__from" data-hue={personHue(sender.username)}><Avatar size="sm" to={null} username={sender.username} /><span><strong>{sender.username}</strong> {link.yours ? 'is you' : 'recommends'}</span></p>
          <h1 className="t-display">{film.title}</h1>
          {meta && <p className="meta"><span>{meta}</span></p>}
        </div></div>
      </div>
    </section>
    <div className="page page--narrow stack stack--loose shared">
      <blockquote className="quote">{link.reason}</blockquote>
      {error && <p className="notice notice--error" role="alert">{error}</p>}
      {link.yours ? <p className="status" style={{ padding: 0 }}>This is your own link. Whoever you give it to reads this page.</p>
      : link.suggestion_id ? <div className="stack stack--tight"><p className="status" role="status" style={{ padding: 0 }}>It is in your recommendations.</p><div className="actions"><Link className="btn btn--primary" to={`/suggestions/${link.suggestion_id}`}>Open it</Link></div></div>
      : user ? <div className="stack stack--tight"><div className="actions"><button className="btn btn--primary" disabled={busy} onClick={() => void keep()} type="button">{busy ? 'Keeping' : 'Keep it'}</button><Link className="btn btn--quiet" to={`/movie/${film.id}`}>About the film</Link></div>
          <p className="hint">You will follow {sender.username}, which is what lets them send you films. You can tell them how it landed once you have watched it.</p></div>
      : !checking && <div className="stack stack--tight">
          <p className="shared__ask">Moodie keeps a recommendation whole: who sent it, why, and what you said back. Join to keep this one, follow {sender.username}, and tell them how it landed.</p>
          <div className="actions"><Link className="btn btn--primary" onClick={joining} state={here} to="/signup">Sign up</Link><Link className="btn btn--secondary" onClick={joining} state={here} to="/signin">Sign in</Link></div>
        </div>}
      {film.overview && <p className="note">{film.overview}</p>}
    </div>
  </>;
}
