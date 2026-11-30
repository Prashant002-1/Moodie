import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Avatar } from '../common/Avatar';
import { useToday } from '../../contexts/TodayContext';
import { useUser } from '../../contexts/UserContext';
import { useResource } from '../../hooks/useResource';
import { apiError } from '../../services/apiClient';
import { Memory, Today, todayService } from '../../services/todayService';
import { imageUrl } from '../../utils/display';
import { listed } from '../../utils/paths';
import { enjoymentLabels } from '../../types/suggestion';
import { LastNight } from './LastNight';

/** The way into Tonight from Home: tonight's film once chosen, the film still to write about, or the hand waiting. */
export function TonightCard({ today }: { today: Today }) {
  const { user } = useUser();
  const load = useCallback((signal: AbortSignal) => todayService.tonight(signal), []);
  const { pick, last } = today.tonight;
  // The hand is read here as well, so the page behind the card opens with it already there.
  const hand = useResource(`${user?.id}:tonight`, load, pick?.film.id ?? 0);
  if (pick) {
    const poster = imageUrl(pick.film.poster_path, 'w154');
    return <Link aria-label={`Tonight: ${pick.film.title}`} className="tonightcard tonightcard--chosen" to="/tonight">
      <span className="poster poster--sm">{poster && <img alt="" src={poster} />}</span>
      <span className="tonightcard__main"><span className="label">Tonight</span><span className="tonightcard__title">{pick.film.title}</span>
        {pick.person && <span className="byline">{pick.can_tell ? `${pick.person.username} thought of you` : `Found through ${pick.person.username}`}</span>}</span>
    </Link>;
  }
  if (last) return <LastNight last={last} />;
  const films = hand.data?.films ?? [];
  if (!films.length) return null;
  const names = [...new Set(films.flatMap(item => item.person ? [item.person.username] : []))];
  const own = films.filter(item => !item.person).length;
  const from = [...names.slice(0, 2), ...(names.length > 2 ? [`${names.length - 2} more`] : []), ...(own ? [own === 1 ? 'one you saved' : `${own} you saved`] : [])];
  return <Link className="tonightcard" to="/tonight">
    <span className="tonightcard__main"><span className="label">Tonight</span><span className="tonightcard__title">What are you watching?</span>
      <span className="byline">{films.length === 1 ? 'One film is waiting' : `${films.length} films are waiting`}{from.length ? `, ${names.length ? 'through' : ''} ${listed(from)}`.replace('  ', ' ') : ''}.</span></span>
    <span aria-hidden="true" className="tonightcard__fan">{films.slice(0, 4).map((item, index) => <span className="poster" key={item.film.id} style={{ ['--i' as string]: index }}>{imageUrl(item.film.poster_path, 'w154') && <img alt="" src={imageUrl(item.film.poster_path, 'w154')!} />}</span>)}</span>
  </Link>;
}

/** Today's question on Home: the prompt, who has answered, and the way to answer or to read the answers. */
export function QuestionCard({ today }: { today: Today }) {
  const { question } = today;
  const friends = question.friends.map(person => person.username);
  const mine = question.mine;
  return <section aria-label="Today’s question" className="question">
    <p className="label">Today’s question</p>
    <h2 className="question__prompt">{question.prompt}</h2>
    {mine ? <Link className="question__mine" to="/daily">
      <span className="poster poster--xs">{imageUrl(mine.film.poster_path, 'w154') && <img alt="" src={imageUrl(mine.film.poster_path, 'w154')!} />}</span>
      <span><span className="strong">{mine.film.title}</span><span className="byline">{question.total === 0 ? 'You are the first to answer.' : 'See what everyone chose'}</span></span>
    </Link> : <>
      {friends.length > 0 && <p className="question__who"><span className="faces">{friends.slice(0, 4).map(name => <Avatar key={name} size="sm" to={null} username={name} />)}</span><span className="byline">{listed([...friends.slice(0, 2), ...(friends.length > 2 ? [`${friends.length - 2} more`] : [])])} {friends.length === 1 ? 'has' : 'have'} answered.</span></p>}
      <div className="actions"><Link className="btn btn--primary" to="/daily?answer=1">Answer with a film</Link><Link className="btn btn--quiet" to="/daily#yesterday">Yesterday</Link></div>
    </>}
  </section>;
}

const ago = (memory: Memory) => memory.years > 0 ? `${memory.years === 1 ? 'A year' : `${memory.years} years`} ago today` : memory.months === 6 ? 'Six months ago today' : 'A month ago today';
/** A viewing from your own diary, a month, half a year or whole years ago. Shown only to you. */
export function MemoryCard({ memory }: { memory: Memory }) {
  const poster = imageUrl(memory.entry.poster_path, 'w154');
  const verdict = memory.entry.enjoyment ? enjoymentLabels[memory.entry.enjoyment as keyof typeof enjoymentLabels] : '';
  return <Link className="memory" to={`/response/${memory.entry.id}`}>
    <span className="poster poster--sm">{poster && <img alt="" loading="lazy" src={poster} />}</span>
    <span className="memory__main"><span className="label">{ago(memory)}</span><span className="memory__title">{memory.entry.title}</span>
      {verdict && <span className="byline">{verdict}</span>}
      {memory.entry.note && <span className="note clamp clamp--2">{memory.entry.note}</span>}</span>
  </Link>;
}

/** Asked once, after a few films, with neither answer chosen for the person. */
export function UsageAsk() {
  const { user, setUsageAnalytics } = useUser();
  const { today } = useToday();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!user || (user.usage_analytics ?? 'unset') !== 'unset' || !today || today.diary < 3) return null;
  const answer = async (choice: 'on' | 'off') => {
    setBusy(true); setError('');
    try { await setUsageAnalytics(choice); } catch (caught) { setError(apiError(caught)); } finally { setBusy(false); }
  };
  return <section aria-label="Measuring" className="ask">
    <h2 className="ask__title">May Moodie measure how you use it?</h2>
    <p className="byline">Which screens are opened and what gets used, so we can see what works. Never your words, the films you choose, or anyone you know. Not used for advertising, and not shared with anyone.</p>
    <div className="actions"><button className="btn btn--secondary btn--small" disabled={busy} onClick={() => void answer('on')} type="button">Yes</button><button className="btn btn--secondary btn--small" disabled={busy} onClick={() => void answer('off')} type="button">No</button><Link className="link t-caption" to="/account?view=privacy">You can change this in Account</Link></div>
    {error && <p className="error t-caption" role="alert">{error}</p>}
  </section>;
}
