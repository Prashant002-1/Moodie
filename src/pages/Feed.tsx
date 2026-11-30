import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ResponseCard } from '../components/response/ResponseCard';
import { Avatar } from '../components/common/Avatar';
import { Mark } from '../components/common/Mark';
import { StarterFilms } from '../components/paths/StarterFilms';
import { MemoryCard, QuestionCard, TonightCard } from '../components/today/TodayCards';
import { useDiary } from '../contexts/DiaryContext';
import { useToday } from '../contexts/TodayContext';
import { useUser } from '../contexts/UserContext';
import { usePagedResource } from '../hooks/usePagedResource';
import { usePageTitle } from '../hooks/usePageTitle';
import { apiError } from '../services/apiClient';
import { ResponseEntry, discoveryService } from '../services/discoveryService';
import { suggestionService } from '../services/suggestionService';
import { imageUrl } from '../utils/display';
import { feelingWords } from '../utils/feelings';
import { personHue } from '../utils/person';

type Scope = 'everyone' | 'following';

/**
 * Home: tonight's film, the day's question, and what people are saying.
 * Nothing here is a count, a status or a prompt (PHILOSOPHY.md, 12). What is waiting for you is in Tonight;
 * what you could do with a recommendation is on its own page.
 */
const Feed = () => {
  const { user } = useUser();
  const { today } = useToday();
  usePageTitle('Home');
  const { revision: diaryRevision } = useDiary();
  const [params, setParams] = useSearchParams();
  // Whose words are shown is the one choice on this page, and it lives in the address.
  const scope: Scope = params.get('view') === 'following' ? 'following' : 'everyone';
  const setScope = (next: Scope) => setParams(next === 'everyone' ? {} : { view: next });
  const [focusRevision, setFocusRevision] = useState(0);
  const [actionError, setActionError] = useState('');
  const actionLocks = useRef(new Set<string>());
  // The account is the identity. A diary change or a return to the window reads the same lists again, in place.
  const key = `${user?.id}:home`;
  const version = `${diaryRevision}:${focusRevision}`;
  const everyone = scope === 'everyone';
  const loadFeed = useCallback(async (cursor: string | undefined, signal: AbortSignal) => {
    // A stream is for words: a verdict nobody wrote anything under stays on the film and the person.
    const result = await discoveryService.feedPage({ scope, limit: 20, cursor, kind: 'written' }, signal);
    return { items: result.entries, next: result.nextCursor };
  }, [scope]);
  const page = usePagedResource(`${key}:${scope}`, loadFeed, version);
  const loadCircle = useCallback(async (_cursor: string | undefined, signal: AbortSignal) => {
    const result = everyone ? await discoveryService.feedPage({ scope: 'following', limit: 18 }, signal) : { entries: [] };
    return { items: result.entries, next: null };
  }, [everyone]);
  const circle = usePagedResource(`${key}:circle:${everyone}`, loadCircle, version);
  // Who sent you a film lately, for the greeting. Names only: how many, and what to do about them, is not Home's business.
  const loadSenders = useCallback(async (_cursor: number | undefined, signal: AbortSignal) => {
    const result = await suggestionService.list({ box: 'received', limit: 3 }, signal);
    return { items: result.suggestions, next: null };
  }, []);
  const notes = usePagedResource(`${key}:senders`, loadSenders, version);
  const senders = [...new Set(notes.items.filter(item => item.origin === 'sent').map(item => item.sender_username))];
  // One poster per friend: their latest.
  const friends = circle.items.filter((entry, index, all) => all.findIndex(other => other.user_id === entry.user_id) === index).slice(0, 6);

  // Coming back to the window brings in what is new, but never under someone
  // who is partway down the page, and not more than once a minute.
  const lastRefresh = useRef(Date.now());
  useEffect(() => {
    const refresh = () => {
      if (window.scrollY > 400 || Date.now() - lastRefresh.current < 60_000) return;
      lastRefresh.current = Date.now();
      setFocusRevision(value => value + 1);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  const toggleLike = async (entry: ResponseEntry) => {
    const lock = `like:${entry.id}`;
    if (actionLocks.current.has(lock)) return;
    actionLocks.current.add(lock); setActionError('');
    // The heart answers the tap at once, and is taken back if the like could not be saved.
    const set = (liked: boolean) => {
      const update = <T extends ResponseEntry,>(items: T[]) => items.map(item => item.id === entry.id ? { ...item, liked, like_count: Math.max(0, item.like_count + (liked ? 1 : -1)) } : item);
      page.updateItems(update); circle.updateItems(update);
    };
    set(!entry.liked);
    try {
      if (entry.liked) await discoveryService.unlike(entry.id); else await discoveryService.like(entry.id);
    } catch (error) { set(Boolean(entry.liked)); setActionError(apiError(error)); }
    finally { actionLocks.current.delete(lock); }
  };
  const hour = new Date().getHours();
  // Someone with almost nothing in their diary is asked about films they have probably seen. Once asked, the films stay until the page is left.
  const starting = Boolean(today && today.diary < 4);
  const [asked, setAsked] = useState(false);
  useEffect(() => { if (starting) setAsked(true); }, [starting]);
  const empty = page.loaded && !page.loading && !page.error && !page.items.length;

  // Home is one column: the same width and the same left edge from the greeting to the last response.
  return <div className="page page--narrow">
    <h1 className="sr-only">Home</h1>
    {actionError && <p className="notice notice--error" role="alert">{actionError}</p>}
    <div className="stack stack--loose">
      {user && <p className="greeting">Good {hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, <strong>{user.username}</strong>.
        {senders.length > 0 && <span className="greeting__more"> {senders.slice(0, 2).map((name, index) => <span key={name}>{index > 0 && ' and '}<Link className="who" to={`/member/${encodeURIComponent(name)}`}>{name}</Link></span>)}{senders.length > 2 && ' and others'} thought of you.</span>}
      </p>}
      {today && <TonightCard today={today} />}
      {today && <QuestionCard today={today} />}
      {asked && <section aria-label="Films you may have seen"><header className="section__head"><h2>Seen any of these?</h2></header><StarterFilms limit={12} /></section>}
      {today?.memory && <MemoryCard memory={today.memory} />}
      {everyone && friends.length > 0 && <section aria-label="New from people you follow"><header className="section__head"><h2>New from friends</h2></header>
        <div className="wall wall--fit">{friends.map(entry => <article className="tile" data-hue={personHue(entry.username)} key={entry.id}>
          <Link aria-label={`${entry.username} on ${entry.title}`} className="tile__art" to={`/response/${entry.id}`}>
            <span className="poster">{imageUrl(entry.poster_path, 'w342') && <img alt="" loading="lazy" src={imageUrl(entry.poster_path, 'w342')!} />}</span>
            <Avatar className="tile__who" size="sm" to={null} username={entry.username} />
          </Link>
          <Link className="tile__name who" to={`/member/${entry.username}`}>{entry.username}</Link>
          <p className="tile__sub">{feelingWords(entry).slice(0, 2).join(' · ') || entry.title}</p>
        </article>)}</div>
      </section>}
      <section aria-label={everyone ? 'What people are saying' : 'What people you follow are saying'}>
        <header className="section__head"><h2>What people are saying</h2>
          {/* A filter, not a row of tabs: it is there for someone who wants it and out of the way of someone who does not. */}
          <label className="sr-only" htmlFor="home-whose">Whose responses</label>
          <select className="select select--quiet" id="home-whose" onChange={event => setScope(event.target.value as Scope)} value={scope}><option value="everyone">Everyone</option><option value="following">People you follow</option></select>
        </header>
        {page.error && <p className="status" role="alert">{page.error} <button className="link" onClick={page.refresh} type="button">Retry</button></p>}
        <div className="responses">{page.items.map(entry => <ResponseCard entry={entry} key={entry.id} onLike={entry => void toggleLike(entry)} />)}</div>
        {page.loading && !page.items.length && <p className="status status--loading" role="status">Loading responses</p>}
        {empty && <div className="empty"><Mark name="seats" /><p>{everyone ? 'Nobody has written anything yet.' : 'Nobody you follow has written anything yet.'}</p><Link className="link" to={everyone ? '/log' : '/people'}>{everyone ? 'Log a film' : 'Find people'}</Link></div>}
        {page.next !== null && <div className="actions" style={{ marginTop: 'var(--m-space-5)' }}><button className="btn btn--secondary" disabled={page.loading} onClick={page.loadMore} type="button">Older responses</button></div>}
      </section>
    </div>
  </div>;
};
export default Feed;
