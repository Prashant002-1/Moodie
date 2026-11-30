import { SafetyActions } from '../components/discovery/SafetyActions';
import { useConfirm } from '../hooks/useConfirm';
import { useEffect, useState } from 'react';
import axios from 'axios';
import { Heart } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useUser } from '../contexts/UserContext';
import { useDiary } from '../contexts/DiaryContext';
import { discoveryService, ResponseEntry } from '../services/discoveryService';
import { apiError } from '../services/apiClient';
import { Feelings } from '../components/response/Feelings';
import { ResponseComments } from '../components/discovery/ResponseComments';
import { ResponseDetails } from '../components/diary/ResponseDetails';
import { KeepRecommendation } from '../components/suggestions/KeepRecommendation';
import { Avatar } from '../components/common/Avatar';
import { formatCalendarDate, imageUrl, releaseYear } from '../utils/display';
import { personHue } from '../utils/person';
import { usePageTitle } from '../hooks/usePageTitle';

export default function Response() {
  const { id } = useParams();
  const { user } = useUser();
  return <ResponseReader key={`${user?.id}:${id}`} id={Number(id)} viewerId={user!.id} />;
}
function ResponseReader({ id, viewerId }: { id: number; viewerId: number }) {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { removeEntry } = useDiary();
  const [entry, setEntry] = useState<ResponseEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  // Removed, made private, or never there: trying again will not bring it back.
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setGone(false);
    discoveryService.response(id, controller.signal).then(next => { if (!controller.signal.aborted) setEntry(next); })
      .catch(error => {
        if (controller.signal.aborted) return;
        setError(apiError(error, 'This response could not be loaded. Try again.'));
        if (axios.isAxiosError(error) && [401, 403, 404, 410].includes(error.response?.status ?? 0)) { setEntry(null); setGone(true); }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, revision]);
  const toggleLike = async () => {
    if (!entry || busy) return;
    setBusy(true); setError('');
    try {
      if (entry.liked) await discoveryService.unlike(id); else await discoveryService.like(id);
      setEntry({ ...entry, liked: !entry.liked, like_count: Math.max(0, entry.like_count + (entry.liked ? -1 : 1)) });
    } catch (error) { setError(apiError(error)); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (busy || !(await confirm({ title: 'Delete this viewing?', body: 'Any reply linked to it is removed too.', action: 'Delete' }))) return;
    setBusy(true); setError('');
    try { await removeEntry(id); navigate('/diary', { replace: true }); }
    catch (error) { setError(apiError(error)); }
    finally { setBusy(false); }
  };
  usePageTitle(entry ? `${entry.username} on ${entry.title}` : 'Response');
  const poster = imageUrl(entry?.poster_path, 'w500');
  const likes = entry?.like_count || 0;
  const problem = error && <p role="alert" className="notice notice--error">{error} <button className="link" onClick={() => setRevision(value => value + 1)} type="button">Retry</button></p>;
  if (!entry) return <div className="page page--narrow">
    {loading ? <p className="status status--loading" role="status">Loading response</p> : <div className="empty">
      <h1>{gone ? 'This response is not available' : 'This response could not be loaded'}</h1>
      {gone ? <p>It may have been removed or made private.</p> : problem}
      <Link className="link" to="/feed">Return home</Link>
    </div>}
  </div>;
  return <article>
    <section className="band">
      <div className="box box--narrow hero" data-hue={personHue(entry.username)}>
        <Link className="poster poster--lg" tabIndex={-1} to={`/movie/${entry.movie_id}`}>{poster && <img alt={`Poster for ${entry.title}`} src={poster} />}</Link>
        <div className="hero__main">
          <div className="hero__head">
            <p className="hero__by"><Avatar username={entry.username} /><Link className="who" to={`/member/${encodeURIComponent(entry.username)}`}>@{entry.username}</Link></p>
            <h1 className="t-display"><Link to={`/movie/${entry.movie_id}`}>{entry.title}</Link>{entry.release_date && <> <span className="year">{releaseYear(entry.release_date)}</span></>}</h1>
            <p className="meta"><span>Watched {formatCalendarDate(entry.watched_on, { dateStyle: 'long' })}</span>{entry.visibility === 'private' && <span>Private</span>}</p>
            <Feelings entry={entry} />
          </div>
        </div>
      </div>
    </section>
    <div className="page page--narrow">
      <div className="reading">
        {problem}
        {entry.note && <p className="note note--lead">{entry.note}</p>}
        <ResponseDetails enjoyment={entry.enjoyment} highlights={entry.highlights} />
        {entry.expression_image_path && <img className="response__photo" src={entry.expression_image_path} alt={entry.expression_image_alt || 'Photo attached to this viewing'} />}
        {entry.visibility === 'public' && <footer className="response__foot">
          <button aria-label={`${entry.liked ? 'Unlike' : 'Like'} ${entry.username}'s response`} aria-pressed={entry.liked} disabled={busy} onClick={() => void toggleLike()} type="button"><Heart aria-hidden="true" fill={entry.liked ? 'currentColor' : 'none'} size={16} />{likes > 0 && <span className="sr-only">{likes} {likes === 1 ? 'like' : 'likes'}</span>}</button>
          <ResponseComments entryId={entry.id} initialCount={entry.comment_count} />
          <span className="push"><KeepRecommendation entryId={entry.id} authorId={entry.user_id} movieId={entry.movie_id} /></span>
        </footer>}
        {/* Your own response: one way to change it. What is rarely wanted is closed until someone opens it. */}
        {viewerId === entry.user_id && <div className="actions">
          <Link className="btn btn--secondary btn--small" to={`/log?entryId=${entry.id}`}>Edit response</Link>
          <details className="disclosure"><summary>Options</summary><div className="actions">
            <Link className="btn btn--secondary btn--small" to={`/suggestions?entryId=${entry.id}`}>Who recommended it</Link>
            <button className="btn btn--secondary btn--small" disabled={busy} onClick={() => void remove()} type="button">Delete viewing</button>
          </div></details>
        </div>}
        <SafetyActions kind="response" targetId={entry.id} personId={entry.user_id} username={entry.username} />
      </div>
    </div>
  </article>;
}
