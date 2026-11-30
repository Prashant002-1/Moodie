import { useCallback, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Mark } from '../components/common/Mark';
import { OwnLinks } from '../components/suggestions/OwnLinks';
import { RecommendationNote } from '../components/suggestions/RecommendationNote';
import { SavedFilms } from '../components/watchlist/SavedFilms';
import { useUser } from '../contexts/UserContext';
import { usePagedResource } from '../hooks/usePagedResource';
import { usePageTitle } from '../hooks/usePageTitle';
import { suggestionService } from '../services/suggestionService';

type InboxBox = 'received' | 'sent' | 'reminders' | 'archived';
// "saved" and "links" are views of this page only. They are never sent to the recommendations API.
type View = InboxBox | 'saved' | 'links';
// What is shown is one choice. The first is what people sent you; the rest are there for someone who goes looking.
const views: [View, string][] = [
  ['received', 'For you'], ['sent', 'From you'], ['reminders', 'With a reminder'], ['saved', 'Saved films'], ['links', 'Links you made'], ['archived', 'Archived'],
];

/**
 * Recommendations: what people thought of you for, as a list to read.
 * No counts and no states are drawn (PHILOSOPHY.md, 12). What became of a recommendation, and what can be done
 * with it, is on its own page; which ones are shown is one filter.
 */
export default function Suggestions() {
  usePageTitle('Recommendations');
  const [params, setParams] = useSearchParams();
  const view = views.find(([value]) => value === params.get('box'))?.[0] ?? 'received';
  const show = (value: View) => setParams(previous => { const next = new URLSearchParams(previous); if (value === 'received') next.delete('box'); else next.set('box', value); return next; });
  return <div className="page page--narrow">
    <header className="page__head page__head--bar"><h1>Recommendations</h1>
      <div><label className="sr-only" htmlFor="recommendations-show">Show</label>
        <select className="select select--quiet" id="recommendations-show" onChange={event => show(event.target.value as View)} value={view}>{views.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
    </header>
    {view === 'saved' ? <SavedFilms /> : view === 'links' ? <OwnLinks /> : <SuggestionInbox box={view} />}
  </div>;
}

const empty: Record<InboxBox, string> = {
  received: 'No recommendations yet.', reminders: 'No reminders.', sent: 'Nothing sent yet.', archived: 'No archived recommendations.',
};

function SuggestionInbox({ box }: { box: InboxBox }) {
  const { user } = useUser();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(params.get('q') ?? '');
  const q = params.get('q') || undefined;
  const personId = Number(params.get('personId')) || undefined;
  const movieId = Number(params.get('movieId')) || undefined;
  const entryId = Number(params.get('entryId')) || undefined;
  const filtered = Boolean(q || personId || movieId || entryId);
  const load = useCallback(async (offset: number | undefined, signal: AbortSignal) => {
    const page = await suggestionService.list({ box, q, personId, movieId, entryId, offset, limit: 30 }, signal);
    return { items: page.suggestions, next: page.nextOffset };
  }, [box, q, personId, movieId, entryId]);
  const page = usePagedResource(`${user?.id}:${box}:${params}`, load);
  return <section aria-label="Recommendations" className="stack">
    <form className="search" role="search" onSubmit={event => { event.preventDefault(); setParams(previous => { const next = new URLSearchParams(previous); if (query.trim()) next.set('q', query.trim()); else next.delete('q'); return next; }); }}>
      <input aria-label="Search recommendations" className="input" maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="Person, film or words" type="search" value={query} />
    </form>
    {(personId || movieId || entryId) && <p className="t-caption muted">Showing this {personId ? 'connection' : movieId ? 'film' : 'viewing'}. <Link className="link" to="/suggestions">All recommendations</Link></p>}
    {page.error && <p className="notice notice--error" role="alert">{page.error} <button className="link" onClick={page.refresh}>Retry</button></p>}
    {page.items.length > 0 && <div className="notes">{page.items.map(item => <RecommendationNote compact={box === 'archived'} headingLevel={2} item={item} key={item.id} viewerId={user!.id} />)}</div>}
    {page.loading && !page.items.length && <p className="status status--loading" role="status">Loading recommendations</p>}
    {page.loaded && !page.loading && !page.items.length && <div className="empty">
      {!filtered && <Mark name="plane" />}
      <p>{filtered ? 'No recommendations match.' : empty[box]}</p>
      {!filtered && box === 'received' && <Link className="link" to="/people">Find people</Link>}
      {!filtered && box === 'sent' && <Link className="link" to="/suggestions/new">Recommend a film</Link>}
    </div>}
    {page.next != null && <div className="actions"><button className="btn btn--secondary" disabled={page.loading} onClick={page.loadMore}>More recommendations</button></div>}
  </section>;
}
