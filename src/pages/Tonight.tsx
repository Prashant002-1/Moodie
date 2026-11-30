import { PointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/common/Avatar';
import { Mark } from '../components/common/Mark';
import { LastNight } from '../components/today/LastNight';
import { useToday } from '../contexts/TodayContext';
import { useUser } from '../contexts/UserContext';
import { usePageTitle } from '../hooks/usePageTitle';
import { useResource } from '../hooks/useResource';
import { apiError } from '../services/apiClient';
import { Tonight as Hand, TonightCandidate, todayService } from '../services/todayService';
import { usage } from '../services/usage';
import { imageUrl, releaseYear } from '../utils/display';
import { personHue } from '../utils/person';

const lengths: [number, string][] = [[0, 'Any length'], [120, 'Under 2 hours'], [90, 'Under 90 minutes']];
const length = (minutes: number | null) => !minutes ? '' : minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
/** Who a film comes through, in the words the rest of Moodie uses. */
function through(item: Pick<TonightCandidate, 'source' | 'person'>) {
  const who = item.person && <Link className="who" to={`/member/${encodeURIComponent(item.person.username)}`}>{item.person.username}</Link>;
  if (item.source === 'friend') return <>{who} thought of you</>;
  if (item.source === 'found') return <>Found through {who}</>;
  if (item.source === 'people') return <>Through {who}</>;
  return <>You saved this</>;
}

/**
 * Tonight: a few films, one at a time, each with the person it came through. Choose one, or pass.
 * Nothing is lost by passing: the hand is the same all day, and every film is still on its own list.
 */
export default function Tonight() {
  const { user } = useUser();
  const { today, refresh } = useToday();
  usePageTitle('Tonight');
  const [at, setAt] = useState(0);
  // How long the person has. It lives in the address, so Back from a film returns to the same hand.
  const [params, setParams] = useSearchParams();
  const within = lengths.find(([minutes]) => minutes === Number(params.get('within')))?.[0] ?? 0;
  const setWithin = (minutes: number) => { setAt(0); setParams(minutes ? { within: String(minutes) } : {}, { replace: true }); };
  const load = useCallback((signal: AbortSignal) => todayService.tonight(signal, within || undefined), [within]);
  const found = useResource(`${user?.id}:tonight${within ? `:${within}` : ''}`, load);
  const [hand, setHand] = useState<Hand | null>(null);
  useEffect(() => { if (found.data) setHand(found.data); }, [found.data]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [drag, setDrag] = useState(0);
  const start = useRef<{ x: number; id: number } | null>(null);
  const films = hand?.films ?? [];
  const front = films[at];
  const done = Boolean(hand) && !hand!.pick && films.length > 0 && at >= films.length;

  const act = async (work: () => Promise<Hand>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { const next = await work(); setHand(within ? await todayService.tonight(undefined, within) : next); setAt(0); refresh(); }
    catch (caught) { setError(apiError(caught, 'That could not be saved. Try again.')); }
    finally { setBusy(false); }
  };
  const choose = (item: TonightCandidate) => {
    usage.log('tonight_acted', { action: 'chose', source: item.source, position: at });
    void act(() => todayService.choose({ movieId: item.film.id, suggestionId: item.suggestion_id }));
  };
  const pass = () => { if (front) { usage.log('tonight_acted', { action: 'passed', source: front.source, position: at }); setAt(at + 1); } };
  const back = () => setAt(Math.max(0, at - 1));

  // The front card follows a finger: far enough left passes it, far enough right brings the last one back.
  const down = (event: PointerEvent) => { if (event.pointerType !== 'mouse') start.current = { x: event.clientX, id: event.pointerId }; };
  const move = (event: PointerEvent) => { if (start.current?.id === event.pointerId) setDrag(event.clientX - start.current.x); };
  const up = (event: PointerEvent) => {
    if (start.current?.id !== event.pointerId) return;
    const moved = event.clientX - start.current.x;
    start.current = null; setDrag(0);
    if (moved < -64) pass(); else if (moved > 64) back();
  };

  const pick = hand?.pick;
  const waiting = today?.waiting;
  return <div className="page page--narrow tonight">
    <header className="page__head"><h1>Tonight</h1></header>
    {error && <p className="notice notice--error" role="alert">{error}</p>}
    {found.error && !hand && <p className="notice notice--error" role="alert">Tonight could not be loaded. <button className="link" onClick={found.refresh} type="button">Try again</button></p>}
    {!hand && !found.error && <div aria-hidden="true" className="tonight__stage"><div className="tonight__deck"><span className="poster tonight__card skeleton" data-pos="0" /></div><p className="skeleton skeleton--line" style={{ width: '40%' }} /><p className="skeleton skeleton--title" /><p className="skeleton skeleton--line" /><p className="skeleton skeleton--line" style={{ width: '70%' }} /></div>}

    {hand && !pick && (films.length > 0 || within > 0) && <div aria-label="How long have you got?" className="tabs tonight__lengths" role="group">{lengths.map(([minutes, label]) => <button aria-pressed={within === minutes} key={minutes} onClick={() => setWithin(minutes)} type="button">{label}</button>)}</div>}
    {hand?.last && !pick && <LastNight last={hand.last} onChange={setHand} />}

    {pick && <section aria-label="Tonight’s film" className="tonight__chosen">
      {imageUrl(pick.film.backdrop_path, 'w780') && <span aria-hidden="true" className="tonight__still"><img alt="" src={imageUrl(pick.film.backdrop_path, 'w780')!} /></span>}
      <div className="tonight__ticket">
        <Link className="poster poster--lg" to={`/movie/${pick.film.id}`}>{imageUrl(pick.film.poster_path, 'w342') && <img alt={`Poster for ${pick.film.title}`} src={imageUrl(pick.film.poster_path, 'w342')!} />}</Link>
        <div className="tonight__words">
          <p className="label">Tonight</p>
          <h2 className="tonight__title"><Link to={`/movie/${pick.film.id}`}>{pick.film.title}</Link></h2>
          <p className="meta">{[pick.film.release_date && releaseYear(pick.film.release_date), length(pick.film.runtime)].filter(Boolean).join(' · ')}</p>
          {pick.person && <p className="byline tonight__from" data-hue={personHue(pick.person.username)}><Avatar size="sm" to={null} username={pick.person.username} /><span>{pick.can_tell ? <><Link to={`/member/${encodeURIComponent(pick.person.username)}`}>{pick.person.username}</Link> thought of you</> : <>Found through <Link to={`/member/${encodeURIComponent(pick.person.username)}`}>{pick.person.username}</Link></>}</span></p>}
        </div>
      </div>
      {pick.words && <blockquote className="quote quote--small">{pick.words}</blockquote>}
      {pick.can_tell && pick.person && (pick.told
        ? <p className="status tonight__told" role="status">{pick.person.username} knows it is tonight.</p>
        : <p className="tonight__tell"><button className="btn btn--secondary" disabled={busy} type="button" onClick={() => { usage.log('tonight_acted', { action: 'told', source: 'friend' }); void act(() => todayService.choose({ movieId: pick.film.id, suggestionId: pick.suggestion_id, tell: true })); }}>Tell {pick.person.username} it’s tonight</button><span className="field__hint">Nobody is told unless you say so.</span></p>)}
      <div className="actions">
        <Link className="btn btn--primary" onClick={() => usage.log('tonight_acted', { action: 'logged', source: pick.can_tell ? 'friend' : pick.person ? 'found' : 'none' })} to={`/log?movieId=${pick.film.id}${pick.suggestion_id ? `&suggestionId=${pick.suggestion_id}` : ''}`}>I watched it</Link>
        <button className="btn btn--quiet" disabled={busy} type="button" onClick={() => { usage.log('tonight_acted', { action: 'cleared', source: 'none' }); void act(() => todayService.unchoose()); }}>Choose another</button>
      </div>
    </section>}

    {hand && !pick && films.length > 0 && !done && front && <section aria-label="Films to choose from" className="tonight__stage">
      {/* The still behind is the front film's. A plain dim, no fade: the room goes dark, the screen stays a screen. */}
      <span aria-hidden="true" className="tonight__still" key={`still-${front.film.id}`}>{imageUrl(front.film.backdrop_path, 'w780') && <img alt="" src={imageUrl(front.film.backdrop_path, 'w780')!} />}</span>
      <div className="tonight__deck" onPointerCancel={up} onPointerDown={down} onPointerMove={move} onPointerUp={up}>
        {films.map((item, index) => {
          const pos = index - at, poster = imageUrl(item.film.poster_path, 'w342');
          return <button aria-hidden={pos !== 0} aria-label={pos > 0 ? `Look at ${item.film.title}` : item.film.title} className="poster tonight__card" data-pos={Math.max(-1, Math.min(3, pos))} disabled={pos <= 0}
            key={item.film.id} onClick={() => setAt(index)} style={pos === 0 && drag ? { transform: `translateX(${drag}px) rotate(${drag / 24}deg)`, transition: 'none' } : undefined} tabIndex={pos > 0 ? 0 : -1} type="button">
            {poster ? <img alt="" draggable={false} src={poster} /> : <span className="tonight__untitled">{item.film.title}</span>}
          </button>;
        })}
      </div>
      <span aria-label={`Film ${at + 1} of ${films.length}`} className="tonight__count" role="img">{films.map((item, index) => <i data-on={index === at || undefined} key={item.film.id} />)}</span>
      <div aria-live="polite" className="tonight__words" key={`words-${front.film.id}`}>
        <p className="byline tonight__from" data-hue={front.person ? personHue(front.person.username) : undefined}>{front.person && <Avatar size="sm" to={null} username={front.person.username} />}<span>{through(front)}</span>{front.due && <span className="badge">Reminder due</span>}</p>
        <h2 className="tonight__title"><Link to={`/movie/${front.film.id}`}>{front.film.title}</Link></h2>
        <p className="meta">{[front.film.release_date && releaseYear(front.film.release_date), length(front.film.runtime)].filter(Boolean).join(' · ')}</p>
        {front.words ? <blockquote className="quote quote--small clamp clamp--5">{front.words}</blockquote> : front.film.overview && <p className="note clamp clamp--3">{front.film.overview}</p>}
        {front.why && <p className="tonight__why">{front.why}</p>}
      </div>
      <div className="actions tonight__actions">
        <button className="btn btn--primary" disabled={busy} onClick={() => choose(front)} type="button">This one tonight</button>
        <button className="btn btn--secondary" disabled={busy} onClick={pass} type="button">Not tonight</button>
        {at > 0 && <button className="btn btn--quiet" onClick={back} type="button">Back</button>}
      </div>
    </section>}

    {done && <section className="empty tonight__end">
      <Mark name="reel" />
      <p>That is today’s hand. Nothing in it is lost: every film is still where it came from.</p>
      <div className="actions"><button className="btn btn--secondary" onClick={() => setAt(0)} type="button">Look again</button><Link className="btn btn--quiet" to="/search">Search for something else</Link></div>
    </section>}

    {hand && !pick && !films.length && <section className="empty">
      <Mark name="seats" />
      {within ? <><p>Nothing waiting is that short.</p><div className="actions"><button className="btn btn--secondary" onClick={() => setWithin(0)} type="button">Any length</button></div></>
      : <><p>Nothing is waiting yet. Films arrive here when a friend sends you one, when someone you follow loves something, or when you save one.</p>
      <div className="actions"><Link className="btn btn--primary" to="/people">Find people</Link><Link className="btn btn--secondary" to="/search">Search films</Link></div></>}
    </section>}

    {hand && <nav aria-label="Everything waiting" className="tonight__more">
      <h2 className="label">Everything waiting</h2>
      <Link to="/suggestions"><span>Recommended to you</span>{waiting && waiting.to_watch > 0 && <span className="tonight__n">{waiting.to_watch} to watch</span>}</Link>
      <Link to="/recommendations"><span>Through people</span></Link>
      <Link to="/suggestions?box=saved"><span>Saved for later</span></Link>
      <Link to="/suggestions?box=sent"><span>Sent by you</span>{waiting && waiting.to_reply > 0 && <span className="tonight__n">{waiting.to_reply} to reply to</span>}</Link>
    </nav>}
  </div>;
}
