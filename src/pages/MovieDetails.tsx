import { filmHint } from '../hooks/usePageTransitions';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ResponseCard } from '../components/response/ResponseCard';
import { SuggestionPreview } from '../components/suggestions/SuggestionPreview';
import { FilmVoices } from '../components/paths/FilmVoices';
import FilmPoster from '../components/features/movie/FilmPoster';
import { useDiary } from '../contexts/DiaryContext';
import { useLibraryState } from '../hooks/useLibraryState';
import { useUser } from '../contexts/UserContext';
import { catalogService } from '../services/catalogService';
import { ResponseEntry, discoveryService } from '../services/discoveryService';
import { usePagedResource } from '../hooks/usePagedResource';
import { useResource } from '../hooks/useResource';
import { Movie } from '../types/movie';
import { formatRuntime, imageUrl, releaseYear } from '../utils/display';
import { personHue } from '../utils/person';
import { usePageTitle } from '../hooks/usePageTitle';

const MovieDetails: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const actionLocks = useRef(new Set<string>());
  const [searchParams] = useSearchParams();
  const { hash } = useLocation();
  const { user } = useUser();
  const { saveFilm, unsaveFilm, revision } = useDiary();
  const library = useLibraryState([Number(id)]);
  const libraryState = library.get(Number(id));
  const [view, setView] = useState<'responses' | 'related'>('responses');
  const [responseScope, setResponseScope] = useState<'following' | 'everyone'>('everyone');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const loadMovie = useCallback((signal: AbortSignal) => catalogService.movie(Number(id), signal), [id]);
  const catalog = useResource(`${user?.id}:${id}`, loadMovie);
  const loadResponses = useCallback(async (offset: number | undefined, signal: AbortSignal) => {
    const result = await discoveryService.filmEntriesPage(Number(id), { offset, scope: responseScope }, signal);
    return { items: result.entries, next: result.nextOffset, metadata: { summary: result.summary, film: result.film } };
  }, [id, responseScope]);
  const responses = usePagedResource(`${user?.id}:responses:${id}:${responseScope}`, loadResponses, revision);
  const publicEntries = responses.items;
  const summary = responses.metadata?.summary;
  const cached = responses.metadata?.film;
  const movie: Movie | null = catalog.data ?? (cached ? { ...cached, overview: cached.overview ?? '', release_date: cached.release_date ?? '', genre_ids: [], popularity: 0, vote_average: 0, vote_count: 0 } : null);
  const setPublicEntries = responses.updateItems;
  usePageTitle(movie?.title ?? 'Film');

  useEffect(() => {
    if (!publicEntries.length || !hash) return;
    const target = document.getElementById(hash.slice(1));
    if (!target) return;
    const frame = window.requestAnimationFrame(() => target.scrollIntoView({ block: 'center' }));
    return () => window.cancelAnimationFrame(frame);
  }, [publicEntries, hash]);

  const toggleSaved = async () => {
    if (!movie || !user || !libraryState || saving) return;
    const wasSaved = libraryState.saved;
    setSaving(true);
    setNotice('');
    try {
      if (wasSaved) await unsaveFilm(movie.id);
      else await saveFilm(movie.id);
      setNotice(wasSaved ? 'Removed from saved films.' : 'Saved for later.');
    } catch {
      // The failure is said once, by the banner that stays in view.
    } finally {
      setSaving(false);
    }
  };

  const toggleLike = async (entry: ResponseEntry) => {
    if (!user) return;
    const actionKey = 'toggleLike-' + entry.id;
    if (actionLocks.current.has(actionKey)) return;
    actionLocks.current.add(actionKey);
    const next = !entry.liked;
    setPublicEntries(current => current.map(item => item.id === entry.id
      ? { ...item, liked: next, like_count: Math.max(0, item.like_count + (next ? 1 : -1)) }
      : item));
    try {
      if (next) await discoveryService.like(entry.id);
      else await discoveryService.unlike(entry.id);
    } catch {
      setPublicEntries(current => current.map(item => item.id === entry.id
        ? { ...item, liked: !next, like_count: Math.max(0, item.like_count + (next ? -1 : 1)) }
        : item));
    } finally { actionLocks.current.delete(actionKey); }
  };

  if (!movie && (catalog.loading || responses.loading)) {
    // The poster that was tapped is already known: the page opens with it in place, and the rest follows.
    const known = filmHint(Number(id));
    return <section aria-busy="true" className="band"><div className="box hero">
      <span className="poster poster--xl hero__poster">{known && <img alt="" src={known.src} />}</span>
      <div className="hero__main"><div className="hero__head">{known?.title ? <h1 className="t-display">{known.title}</h1> : <p className="skeleton skeleton--title" />}<p className="skeleton skeleton--line" style={{ width: '9rem' }} /></div>
        <div><p className="skeleton skeleton--line" /><p className="skeleton skeleton--line" /><p className="skeleton skeleton--line" style={{ width: '60%' }} /></div></div>
      <p className="sr-only" role="status">Loading film</p>
    </div></section>;
  }
  if (!movie) return <div className="page page--narrow"><div className="empty"><h1>Film could not be loaded</h1><div className="actions"><button className="btn btn--secondary" onClick={() => { catalog.refresh(); responses.refresh(); }} type="button">Retry film</button><Link className="link" to="/search">Search films</Link></div></div></div>;

  const poster = imageUrl(movie.poster_path, 'w500');
  const still = imageUrl(movie.backdrop_path, 'w1280');
  const runtime = formatRuntime(movie.runtime);
  const fromPerson = searchParams.get('from');
  const throughFilm = searchParams.get('through');
  const viewings = libraryState?.viewing_count ?? 0;
  // People you follow come first; within each group the order is the server's.
  const ordered = [...publicEntries.filter(entry => entry.following), ...publicEntries.filter(entry => !entry.following)];

  return <>
    <section className="band">
      {/* The film's wide still, dimmed evenly, behind the top of the page: the screen in the room. */}
      {still && <span aria-hidden="true" className="hero__still"><img alt="" src={still} /></span>}
      <div className={still ? 'box hero hero--still' : 'box hero'}>
        <span className="poster poster--xl hero__poster">{poster && <img alt={`Poster for ${movie.title}`} src={poster} />}</span>
        <div className="hero__main">
          <div className="hero__head">
            {fromPerson && throughFilm && <p className="byline" data-hue={personHue(fromPerson)}>From <Link to={`/member/${fromPerson}`}>@{fromPerson}</Link>, through {throughFilm}</p>}
            <h1 className="t-display">{movie.title}{movie.release_date && <> <span className="year">{releaseYear(movie.release_date)}</span></>}</h1>
            {(runtime || !!summary?.total) && <p className="meta">
              {runtime && <span>{runtime}</span>}
              {!!summary?.total && <span>{summary.total} {summary.total === 1 ? 'response' : 'responses'}</span>}
            </p>}
          </div>
          {movie.overview && <p className="note hero__about">{movie.overview}</p>}
          {user ? <div className="actions hero__actions">
            <Link aria-label={viewings ? `Log ${movie.title} again` : `Log ${movie.title}`} className="btn btn--primary" to={`/log?movieId=${movie.id}`}>Log</Link>
            <Link className="btn btn--secondary" to={`/suggestions/new?movieId=${movie.id}`}>Recommend</Link>
            <button aria-pressed={Boolean(libraryState?.saved)} className="btn btn--secondary" disabled={saving || !libraryState} onClick={() => void toggleSaved()} type="button">{libraryState?.saved ? 'Saved' : 'Save'}</button>
            {viewings > 0 && <Link className="link t-callout" to={`/diary?movieId=${movie.id}`}>Your {viewings === 1 ? 'viewing' : `${viewings} viewings`}</Link>}
          </div> : <p className="hint hero__actions">Sign in to save this film or add a response.</p>}
        </div>
      </div>
    </section>

    <div className="page stack stack--loose">
      {(notice || library.error || catalog.error) && <div className="stack">
        {notice && <p className="t-callout secondary" role="status">{notice}</p>}
        {library.error && <p className="notice notice--error" role="alert">{library.error} <button className="link" onClick={library.refresh} type="button">Retry library status</button></p>}
        {catalog.error && <p className="notice" role="alert">Film catalog details are unavailable. <button className="link" onClick={catalog.refresh} type="button">Retry catalog</button></p>}
      </div>}
      <SuggestionPreview movieId={movie.id} />
      {user && <FilmVoices movieId={movie.id} version={revision} />}

      <div>
        {/* One line: what is shown at the left, whose at the right. */}
        <div className="switches">
          <div aria-label="Choose film view" className="tabs" role="group">
            <button aria-pressed={view === 'responses'} onClick={() => setView('responses')} type="button">Responses</button>
            <button aria-pressed={view === 'related'} onClick={() => setView('related')} type="button">More films</button>
          </div>
          {view === 'responses' && <div aria-label="Filter film responses" className="tabs" role="group">
            <button aria-pressed={responseScope === 'everyone'} onClick={() => setResponseScope('everyone')} type="button">Everyone</button>
            <button aria-pressed={responseScope === 'following'} onClick={() => setResponseScope('following')} type="button">Following</button>
          </div>}
        </div>

        {view === 'responses' && <>
          {responses.error && <p className="status" role="alert">{responses.error} <button className="link" onClick={responses.refresh} type="button">Retry responses</button></p>}
          {ordered.length > 0 && <section aria-label={`Public responses to ${movie.title}`} className="columns responses--film">
            {ordered.map(entry => <div id={`response-${entry.id}`} key={entry.id}><ResponseCard entry={entry} onLike={entry => void toggleLike(entry)} ownUserId={user?.id} /></div>)}
          </section>}
          {responses.loading && <p className="status status--loading" role="status">Loading responses</p>}
          {!publicEntries.length && responses.loaded && !responses.loading && <p className="status">{responseScope === 'following' ? 'No responses from people you follow.' : 'No public responses.'}</p>}
          {responses.next !== null && <div className="actions" style={{ marginTop: 'var(--m-space-5)' }}><button className="btn btn--secondary" disabled={responses.loading} onClick={responses.loadMore} type="button">Load more responses</button></div>}
        </>}

        {view === 'related' && <RelatedFilms movieId={movie.id} />}
      </div>
    </div>
  </>;
};

function RelatedFilms({ movieId }: { movieId: number }) {
  const load = useCallback((signal: AbortSignal) => catalogService.related(movieId, signal), [movieId]);
  const related = useResource(String(movieId), load);
  return <>{related.loading && <p className="status status--loading" role="status">Loading related films</p>}
    {related.error && <p className="status" role="alert">{related.error} <button className="link" onClick={related.refresh} type="button">Retry related films</button></p>}
    {!!related.data?.length && <div className="wall" style={{ marginTop: 'var(--m-space-5)' }}>{related.data.map(movie => <FilmPoster key={movie.id} movie={movie} />)}</div>}
    {related.loaded && !related.data?.length && <p className="status">No related films found.</p>}
  </>;
}

export default function ScopedMovieDetails() {
  const { id } = useParams();
  const { user } = useUser();
  return <MovieDetails key={`${user?.id}:${id}`} />;
}
