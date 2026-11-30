import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useDiary } from '../contexts/DiaryContext';
import { useUser } from '../contexts/UserContext';
import { usePagedResource } from '../hooks/usePagedResource';
import { diaryService } from '../services/diaryService';
import { ResponseDetails } from '../components/diary/ResponseDetails';
import { Feelings } from '../components/response/Feelings';
import { formatCalendarDate, imageUrl, releaseYear } from '../utils/display';
import { usePageTitle } from '../hooks/usePageTitle';
import { Mark } from '../components/common/Mark';

export default function Diary() {
  const { error, refresh } = useDiary();
  usePageTitle('Diary');
  const [params] = useSearchParams();
  const movieId = Number(params.get('movieId')) > 0 ? Number(params.get('movieId')) : undefined;
  // Saved films live on the Watchlist page.
  if (params.get('view') === 'saved') return <Navigate replace to="/suggestions?box=saved" />;
  return <>
    <section className="band band--tight"><div className="box box--narrow page__head" style={{ marginBottom: 0 }}>
      <h1>Diary</h1>
    </div></section>
    <div className="page page--narrow">
      {error && <p className="notice notice--error" role="alert" style={{ marginBottom: 'var(--m-space-4)' }}>{error} <button className="link" onClick={() => void refresh()} type="button">Retry</button></p>}
      <ViewingHistory key={movieId ?? 'all'} movieId={movieId} />
    </div>
  </>;
}

function ViewingHistory({ movieId }: { movieId?: number }) {
  const { user } = useUser();
  const { revision } = useDiary();
  // The filter and the search live in the address, so Back from a response returns to the same list.
  const [params, setParams] = useSearchParams();
  const term = params.get('q') ?? '';
  const visibility = params.get('visibility') === 'public' ? 'public' : params.get('visibility') === 'private' ? 'private' : 'all';
  const [query, setQuery] = useState(term);
  useEffect(() => setQuery(term), [term]);
  const show = (next: { q?: string; visibility?: 'all' | 'public' | 'private' }) => setParams(previous => {
    const updated = new URLSearchParams(previous);
    const q = next.q ?? term, who = next.visibility ?? visibility;
    if (q) updated.set('q', q); else updated.delete('q');
    if (who === 'all') updated.delete('visibility'); else updated.set('visibility', who);
    return updated;
  });
  const setVisibility = (value: 'all' | 'public' | 'private') => show({ visibility: value });
  const load = useCallback(async (offset: number | undefined, signal: AbortSignal) => {
    const result = await diaryService.page({ movieId, q: term || undefined, visibility: visibility === 'all' ? undefined : visibility, limit: 30, offset }, signal);
    return { items: result.entries, next: result.nextOffset };
  }, [movieId, term, visibility]);
  const page = usePagedResource(`${user?.id}:diary:${movieId}:${term}:${visibility}`, load, revision);
  const items = page.items;
  const months = useMemo(() => {
    const groups = new Map<string, typeof items>();
    for (const entry of items) {
      const month = entry.watched_on.slice(0, 7);
      groups.set(month, [...(groups.get(month) ?? []), entry]);
    }
    return [...groups];
  }, [items]);
  const filtered = Boolean(term) || visibility !== 'all';
  return <section aria-label="Your viewings">
    {movieId && <header className="actions actions--spread" style={{ marginBottom: 'var(--m-space-5)' }}><h2>{page.items[0]?.title ?? 'Film history'}</h2><Link className="link" to="/diary">All viewings</Link></header>}
    {/* The diary is the list. Search and the one filter sit above it, as quiet as they can be. */}
    <div className="toolbar toolbar--quiet">
      <form className="search" role="search" onSubmit={event => { event.preventDefault(); show({ q: query.trim() }); }}>
        <input aria-label="Search your diary" className="input" maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="Film or words" type="search" value={query} />
      </form>
      <label className="sr-only" htmlFor="diary-visibility">Show</label>
      <select className="select select--quiet" id="diary-visibility" onChange={event => setVisibility(event.target.value as 'all' | 'public' | 'private')} value={visibility}><option value="all">Everything</option><option value="public">Public</option><option value="private">Only you</option></select>
    </div>
    {page.error && <p className="notice notice--error" role="alert" style={{ marginTop: 'var(--m-space-4)' }}>{page.error} <button className="link" onClick={page.refresh} type="button">Retry</button></p>}
    {months.map(([month, entries]) => <section className="section" key={month} aria-labelledby={`month-${month}`}>
      <header className="section__head"><h2 id={`month-${month}`}>{formatCalendarDate(`${month}-01`, { month: 'long', year: 'numeric' })}</h2></header>
      <div className="list">{entries.map((entry, index) => {
        const poster = imageUrl(entry.poster_path, 'w342');
        const day = entry.watched_on.slice(0, 10);
        // Several films on one day share the day: it is set once, beside the first.
        const sameDay = index > 0 && entries[index - 1].watched_on.slice(0, 10) === day;
        return <article className="entry" key={entry.id}>
          <time className="entry__day" dateTime={day}>
            {!sameDay && <span aria-hidden="true" className="entry__n">{formatCalendarDate(day, { day: 'numeric' })}</span>}
            {!sameDay && <span aria-hidden="true" className="label">{formatCalendarDate(day, { weekday: 'short' })}</span>}
            <span className="sr-only">{formatCalendarDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
          </time>
          <Link className="poster" tabIndex={-1} to={`/movie/${entry.movie_id}`}>{poster && <img alt={`Poster for ${entry.title}`} loading="lazy" src={poster} />}</Link>
          <div className="entry__main">
            <h3 className="row__title"><Link to={`/response/${entry.id}`}>{entry.title}</Link>{entry.release_date && <> <span className="year">{releaseYear(entry.release_date)}</span></>}</h3>
            <Feelings entry={entry} />
            {entry.note && <p className="note clamp">{entry.note}</p>}
            {entry.expression_image_path && <img alt={entry.expression_image_alt || 'Photo attached to this response'} className="response__photo" loading="lazy" src={entry.expression_image_path} />}
            <ResponseDetails enjoyment={entry.enjoyment} highlights={entry.highlights} />
          </div>
        </article>;
      })}</div>
    </section>)}
    {page.loading && <p className="status status--loading" role="status">Loading viewings</p>}
    {page.loaded && !page.loading && !page.error && !page.items.length && <div className="empty">
      {!filtered && !movieId && <Mark name="ticket" />}
      <p>{filtered ? 'No responses match these filters.' : movieId ? 'No viewings of this film.' : 'Your diary is empty.'}</p>
      {filtered ? <button className="link" onClick={() => show({ q: '', visibility: 'all' })} type="button">Clear filters</button>
        : <Link className="btn btn--primary" to={movieId ? `/log?movieId=${movieId}` : '/log'}>Log a film</Link>}
    </div>}
    {page.next !== null && <div className="actions" style={{ marginTop: 'var(--m-space-5)' }}><button className="btn btn--secondary" disabled={page.loading} onClick={page.loadMore} type="button">Older viewings</button></div>}
  </section>;
}
