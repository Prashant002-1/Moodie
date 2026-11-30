import { linkAddress, linkService, type NewLink } from '../services/linkService';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useUser } from '../contexts/UserContext';
import { catalogService } from '../services/catalogService';
import { suggestionService } from '../services/suggestionService';
import { pathService, Recipient } from '../services/pathService';
import { RecipientWhy } from '../components/paths/Reason';
import { listed } from '../utils/paths';
import { apiError } from '../services/apiClient';
import type { FilmSuggestion, SuggestionRecipient } from '../types/suggestion';
import type { Movie } from '../types/movie';
import { imageUrl, releaseYear } from '../utils/display';
import { personHue } from '../utils/person';
import { Avatar } from '../components/common/Avatar';
import { RecommendationNote } from '../components/suggestions/RecommendationNote';
import { usePageTitle } from '../hooks/usePageTitle';

/** Writing a recommendation: a film, a person, and why, with the note they will receive beside it. */
export default function SendSuggestion() {
  const { user } = useUser();
  usePageTitle('Recommend a film');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const movieId = Number(params.get('movieId')) || undefined;
  const sourceEntryId = Number(params.get('sourceEntryId')) || undefined;
  const [film, setFilm] = useState<Movie | null>(null);
  const [films, setFilms] = useState<Movie[]>([]);
  const [filmQuery, setFilmQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [filmPage, setFilmPage] = useState(0);
  const [filmPages, setFilmPages] = useState(0);
  const [people, setPeople] = useState<(SuggestionRecipient & { reason?: Recipient['reason'] })[]>([]);
  // Followers who have already written about this film in public.
  const [wrote, setWrote] = useState<string[]>([]);
  const [personQuery, setPersonQuery] = useState(params.get('recipient') ?? '');
  const [recipient, setRecipient] = useState<SuggestionRecipient | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [recipientError, setRecipientError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [finding, setFinding] = useState(false);
  const [loadingPeople, setLoadingPeople] = useState(true);
  const [loadingFilm, setLoadingFilm] = useState(Boolean(movieId));
  // For someone who is not on Moodie yet: the same film and words, as a link to hand to them.
  const [asLink, setAsLink] = useState(params.get('link') === '1');
  const [made, setMade] = useState<NewLink | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!movieId) return;
    let active = true;
    setLoadingFilm(true);
    catalogService.movie(movieId).then(next => { if (active) setFilm(next); })
      .catch(error => { if (active) setError(apiError(error, 'This film could not be loaded. Try again.')); })
      .finally(() => { if (active) setLoadingFilm(false); });
    return () => { active = false; };
  }, [movieId, revision]);
  useEffect(() => {
    const controller = new AbortController();
    setLoadingPeople(true); setRecipientError('');
    const timer = window.setTimeout(() => {
      // With a film chosen, the people it suits come first, each with the reason.
      const filmId = film?.id ?? movieId;
      (filmId ? pathService.recipients(filmId, personQuery, controller.signal).then(result => { if (!controller.signal.aborted) setWrote(result.wrote.map(person => person.username)); return result.people; })
        : suggestionService.recipients(personQuery, controller.signal)).then((next: (SuggestionRecipient & { reason?: Recipient['reason'] })[]) => {
        if (controller.signal.aborted) return;
        setPeople(next);
        if (params.get('recipientId')) setRecipient(previous => previous ?? next.find(person => person.id === Number(params.get('recipientId'))) ?? null);
      }).catch(error => { if (!controller.signal.aborted) { setPeople([]); setRecipientError(apiError(error, 'People could not be loaded. Try again.')); } })
        .finally(() => { if (!controller.signal.aborted) setLoadingPeople(false); });
    }, 180);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [personQuery, params, revision, film?.id, movieId]);

  const findFilm = async (page = 1) => {
    const query = page === 1 ? filmQuery.trim() : searchedQuery;
    if (!query || finding) return;
    setFinding(true); setError('');
    try {
      const result = await catalogService.search(query, page);
      setFilms(previous => page === 1 ? result.results : [...new Map([...previous, ...result.results].map(item => [item.id, item])).values()]);
      setFilmPage(result.page); setFilmPages(result.total_pages); setSearchedQuery(query);
    } catch (error) { setError(apiError(error, 'Film search could not be loaded.')); }
    finally { setFinding(false); }
  };
  const noFollowers = !loadingPeople && !people.length && !wrote.length && !personQuery && !recipient && !recipientError;
  const send = async () => {
    if (!film || !reason.trim() || busy) return;
    if (asLink || noFollowers) {
      setBusy(true); setError('');
      try { setMade(await linkService.create(film.id, reason.trim())); }
      catch (error) { setError(apiError(error)); }
      finally { setBusy(false); }
      return;
    }
    if (!recipient) return;
    setBusy(true); setError('');
    try {
      const result = await suggestionService.create({ origin: 'sent', movieId: film.id, recipientId: recipient.id, reason: reason.trim(),
        ...(sourceEntryId && film.id === movieId ? { sourceEntryId } : {}) });
      navigate(`/suggestions/${result.id}`, { replace: true, state: { sent: recipient.username } });
    } catch (error) { setError(apiError(error)); }
    finally { setBusy(false); }
  };

  // With nobody following yet, a link is the only way a film can reach someone, so it is the way offered.
  const viaLink = asLink || noFollowers;
  const missing = !viaLink && !recipient ? 'Choose who this is for.' : !reason.trim() ? 'Say why you thought of them.' : '';
  const address = made ? linkAddress(made.path) : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setCopied(true); }
    catch { setCopied(false); setError('The link could not be copied. Select it and copy it by hand.'); }
  };
  const share = () => { void navigator.share?.({ title: `${film?.title ?? 'A film'}, from ${user?.username ?? 'a friend'}`, url: address }).catch(() => undefined); };
  const poster = imageUrl(film?.poster_path, 'w154');
  // The note exactly as the other person will open it: from you, in your colour, with these words.
  const draft: FilmSuggestion | null = film && user ? {
    id: 0, origin: 'sent', reason, sender_id: user.id, sender_username: user.username, recipient_id: recipient?.id ?? 0, recipient_username: recipient?.username ?? '',
    movie_id: film.id, title: film.title, poster_path: film.poster_path, backdrop_path: film.backdrop_path ?? null, release_date: film.release_date || null,
    created_at: '', updated_at: '', archived: false, status: 'suggested', progress: 'sent', linked_entry_id: null, remind_at: null,
    source_entry_id: null, source_note: null, source_feelings: null, reply: null, message_count: 0, conversation_open: true,
  } : null;
  return <div className="page">
    <header className="page__head"><h1>Recommend a film</h1></header>
    {error && <p className="notice notice--error" role="alert" style={{ marginBottom: 'var(--m-space-5)' }}>{error} <button className="link" onClick={() => setRevision(value => value + 1)}>Retry loading</button></p>}
    {/* Recommendations go to followers. With none, say so before any film is chosen. */}
    {made && film ? <section aria-label="Your link" className="linkmade">
      <div className="row row--center"><span className="poster poster--sm">{poster && <img alt="" src={poster} />}</span><div className="row__main"><p className="label">A link to</p><h2 className="row__title">{film.title}</h2></div></div>
      <p>Give this to the person it is for. They can read it without an account, and joining puts the film in their recommendations with your words.</p>
      <div className="linkmade__address"><input aria-label="The link" className="input" onFocus={event => event.currentTarget.select()} readOnly value={address} /><button className="btn btn--primary" onClick={() => void copy()} type="button">{copied ? 'Copied' : 'Copy'}</button></div>
      {typeof navigator !== 'undefined' && 'share' in navigator && <div className="actions"><button className="btn btn--secondary" onClick={share} type="button">Share</button></div>}
      <p className="hint">It opens for 60 days, for up to 25 people. Whoever has it can read your name, the film and your words, and nothing else of yours. Take it back at any time under Recommendations, Links. This address is shown once.</p>
      <div className="actions"><Link className="btn btn--quiet" to="/suggestions?box=links">Your links</Link><Link className="btn btn--quiet" to="/suggestions">Done</Link></div>
    </section>
    : !film ? loadingFilm ? <p className="status status--loading" role="status">Loading film</p> : <section aria-label="Choose a film" className="stack">
      <form className="search page--narrow" role="search" onSubmit={event => { event.preventDefault(); void findFilm(); }}><input aria-label="Find a film to recommend" autoFocus className="input" placeholder="Film title" type="search" value={filmQuery} onChange={event => setFilmQuery(event.target.value)} /><button className="btn btn--secondary" disabled={finding || !filmQuery.trim()}>Find film</button></form>
      {finding && <p className="status" role="status">Searching films</p>}
      {films.length > 0 && <ul className="poster-grid">{films.map(item => <li key={item.id}><button className="poster-grid__item tile pick" onClick={() => setFilm(item)} type="button">
        <span className="poster">{imageUrl(item.poster_path, 'w342') && <img alt="" loading="lazy" src={imageUrl(item.poster_path, 'w342')!} />}</span>
        <span className="tile__title">{item.title}</span>
        {item.release_date && <span className="tile__sub">{releaseYear(item.release_date)}</span>}
      </button></li>)}</ul>}
      {searchedQuery && !films.length && !finding && <p className="status">No films found.</p>}
      {filmPage < filmPages && <div className="actions"><button className="btn btn--secondary" disabled={finding} onClick={() => void findFilm(filmPage + 1)}>More films</button></div>}
      {noFollowers && <p className="hint">Nobody follows you yet, so this will be a link you can give to anyone. <Link className="link" to="/people?view=discover">Find people</Link></p>}
    </section> : <form className="recommend" onSubmit={event => { event.preventDefault(); void send(); }}>
      <fieldset className="recommend__fields" disabled={busy}>
        <legend className="sr-only">Personal recommendation</legend>
        <div className="row row--center">
          <Link className="poster poster--sm" tabIndex={-1} to={`/movie/${film.id}`}>{poster && <img alt={`Poster for ${film.title}`} src={poster} />}</Link>
          <div className="row__main"><h2 className="row__title"><Link to={`/movie/${film.id}`}>{film.title}</Link>{film.release_date && <> <span className="year">{releaseYear(film.release_date)}</span></>}</h2><p className="t-caption"><button className="link" onClick={() => setFilm(null)} type="button">Choose another film</button></p></div>
        </div>
        <div className="stack">
          {viaLink ? <div className="field"><span className="legend">Who is this for?</span>
            <p>Anyone you give the link to. {noFollowers ? <span className="hint">Nobody follows you yet. <Link className="link" to="/people?view=discover">Find people</Link></span> : <button className="link t-caption" onClick={() => setAsLink(false)} type="button">Choose a follower instead</button>}</p>
          </div> : recipient ? <div className="field"><span className="legend">Who is this for?</span>
            <p className="row row--center" data-hue={personHue(recipient.username)}><Avatar to={null} username={recipient.username} /><span className="row__main"><strong className="who">{recipient.username}</strong></span><button className="link t-caption" onClick={() => setRecipient(null)} type="button">Change<span className="sr-only"> person</span></button></p>
          </div> : <>
            <div className="field"><label htmlFor="recipient-search">Who is this for?</label><input className="input" id="recipient-search" type="search" maxLength={100} value={personQuery} onChange={event => setPersonQuery(event.target.value)} placeholder="Someone who follows you" /></div>
            {recipientError && <p className="notice notice--error" role="alert">{recipientError} <button type="button" className="link" onClick={() => setRevision(value => value + 1)}>Retry</button></p>}
            {loadingPeople ? <p className="status" role="status">Finding people</p> : <>
              {people.length > 0 && <ul className="people-pick">{people.map(person => <li key={person.id}><button className="person-pick" data-hue={personHue(person.username)} type="button" onClick={() => setRecipient(person)}>
                <Avatar to={null} username={person.username} />
                <span><strong className="who truncate">{person.username}</strong>{person.reason ? <span className="t-caption secondary"><RecipientWhy reason={person.reason} /></span> : person.bio && <span className="t-caption muted truncate"> {person.bio}</span>}</span>
              </button></li>)}</ul>}
              {wrote.length > 0 && !personQuery && <p className="hint">{listed(wrote.slice(0, 3))}{wrote.length > 3 ? ` and ${wrote.length - 3} more` : ''} {wrote.length === 1 ? 'has' : 'have'} already written about it.</p>}
              {!people.length && !recipientError && !wrote.length && <p className="status">No one found. Recommendations go to people who follow you.</p>}
            </>}
            <p className="hint">Not on Moodie yet? <button className="link" onClick={() => setAsLink(true)} type="button">Send it as a link</button></p>
          </>}
        </div>
        <div className="field"><label htmlFor="suggestion-reason">Why this film for them?</label><textarea className="textarea" id="suggestion-reason" required maxLength={1000} rows={5} value={reason} onChange={event => setReason(event.target.value)} /></div>
      </fieldset>
      {draft && <section aria-label="Preview" className="recommend__preview">
        <p className="label">{viaLink ? 'What they will read' : recipient ? `What ${recipient.username} will receive` : 'What they will receive'}</p>
        <RecommendationNote item={draft} preview viewerId={draft.recipient_id} />
      </section>}
      <div className="recommend__send stack stack--tight"><div className="actions"><button className="btn btn--primary" disabled={!film || (!viaLink && !recipient) || !reason.trim() || busy}>{viaLink ? (busy ? 'Making the link' : 'Make the link') : busy ? 'Sending' : 'Send recommendation'}</button><Link className="btn btn--quiet" to={movieId ? `/movie/${movieId}` : '/suggestions'}>Cancel</Link></div>{missing && <p className="hint">{missing}</p>}</div>
    </form>}
  </div>;
}
