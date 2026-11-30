import { useCallback, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/common/Avatar';
import { FilmPicker } from '../components/diary/FilmPicker';
import { useToday } from '../contexts/TodayContext';
import { useUser } from '../contexts/UserContext';
import { usePageTitle } from '../hooks/usePageTitle';
import { useResource } from '../hooks/useResource';
import { apiError } from '../services/apiClient';
import { DailyGroup, Enjoyment, localDay, todayService } from '../services/todayService';
import { usage } from '../services/usage';
import { DraftFilm } from '../types/responseDraft';
import { enjoymentLabels } from '../types/suggestion';
import { imageUrl, releaseYear } from '../utils/display';
import { listed } from '../utils/paths';

const verdicts: Enjoyment[] = ['loved', 'liked', 'mixed', 'not_for_me'];
function who(group: DailyGroup) {
  const names = [...(group.you ? ['You'] : []), ...group.people.slice(0, 3).map(person => person.username)];
  const more = group.more + Math.max(0, group.people.length - 3);
  return listed([...names, ...(more > 0 ? [`${more} more`] : [])]);
}
const Group = ({ group }: { group: DailyGroup }) => <li className="row row--center">
  <Link className="poster poster--sm" tabIndex={-1} to={`/movie/${group.film.id}`}>{imageUrl(group.film.poster_path, 'w154') && <img alt="" loading="lazy" src={imageUrl(group.film.poster_path, 'w154')!} />}</Link>
  <div className="row__main">
    <p className="row__title"><Link to={`/movie/${group.film.id}`}>{group.film.title}</Link>{group.film.release_date && <> <span className="year">{releaseYear(group.film.release_date)}</span></>}</p>
    <p className="question__who"><span className="faces">{group.people.slice(0, 4).map(person => <Avatar key={person.id} size="sm" to={null} username={person.username} />)}</span><span className={group.you ? 'byline strong' : 'byline'}>{who(group)}</span></p>
  </div>
</li>;

/** The question for the day and what people chose. Before you answer you see who has, not what. */
export default function Daily() {
  const { user } = useUser();
  const { refresh } = useToday();
  usePageTitle('Today’s question');
  const [params, setParams] = useSearchParams();
  const [version, setVersion] = useState(0);
  const load = useCallback((signal: AbortSignal) => todayService.daily(localDay(), signal), []);
  const found = useResource(`${user?.id}:daily`, load, version);
  const daily = found.data;
  const answering = params.get('answer') === '1';
  const setAnswering = (on: boolean) => setParams(on ? { answer: '1' } : {}, { replace: true });
  const [film, setFilm] = useState<DraftFilm | null>(null);
  const [keep, setKeep] = useState<Enjoyment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); setFilm(null); setKeep(null); setAnswering(false); setVersion(value => value + 1); refresh(); }
    catch (caught) { setError(apiError(caught, 'That could not be saved. Try again.')); }
    finally { setBusy(false); }
  };
  const friends = daily?.answered.following.map(person => person.username) ?? [];
  const others = daily ? daily.answered.total - friends.length : 0;
  const waitingLine = !daily || daily.revealed || daily.answered.total === 0 ? '' : friends.length
    ? `${listed([...friends.slice(0, 2), ...(friends.length > 2 || others > 0 ? [`${friends.length - Math.min(2, friends.length) + others} more`] : [])])} ${daily.answered.total === 1 ? 'has' : 'have'} answered. Answer to see what they chose.`
    : `${daily.answered.total === 1 ? 'One person has' : `${daily.answered.total} people have`} answered. Answer to see what they chose.`;

  return <div className="page page--narrow">
    {found.error && !daily && <p className="notice notice--error" role="alert">The question could not be loaded. <button className="link" onClick={found.refresh} type="button">Try again</button></p>}
    {!daily && !found.error && <div aria-hidden="true"><p className="skeleton skeleton--line" style={{ width: '30%' }} /><p className="skeleton skeleton--title" /><p className="skeleton skeleton--title" style={{ width: '60%' }} /></div>}
    {daily && <div className="stack stack--loose">
      <header className="question question--page">
        <p className="label">Today’s question</p>
        <h1 className="question__prompt">{daily.question.prompt}</h1>
        {daily.revealed && !daily.answers.length && <p className="byline">Nobody has answered yet.</p>}
        {waitingLine && <p className="byline">{waitingLine}</p>}
        {error && <p className="notice notice--error" role="alert">{error}</p>}
        {daily.open && !answering && <div className="actions">
          <button className={daily.mine ? 'btn btn--secondary' : 'btn btn--primary'} onClick={() => { setAnswering(true); usage.log('daily_opened', { source: 'home', answered: Boolean(daily.mine) }); }} type="button">{daily.mine ? 'Change your answer' : 'Answer with a film'}</button>
          {daily.mine && <button className="btn btn--quiet" disabled={busy} onClick={() => void run(() => todayService.clearAnswer())} type="button">Take it back</button>}
        </div>}
      </header>

      {answering && daily.open && <section aria-label="Your answer" className="stack">
        {film ? <>
          <div className="row row--center">
            <span className="poster poster--sm">{imageUrl(film.poster_path, 'w154') && <img alt="" src={imageUrl(film.poster_path, 'w154')!} />}</span>
            <div className="row__main"><p className="row__title">{film.title}{film.release_date && <> <span className="year">{releaseYear(film.release_date)}</span></>}</p><button className="link t-caption" onClick={() => setFilm(null)} type="button">Choose another film</button></div>
          </div>
          <fieldset className="field">
            <legend>Also put it in your diary <span className="field__hint">Optional</span></legend>
            <div className="chips">{verdicts.map(value => <button aria-pressed={keep === value} className="chip" key={value} onClick={() => setKeep(keep === value ? null : value)} type="button">{enjoymentLabels[value]}</button>)}</div>
            <p className="field__hint">It is added as a short response everyone can see, unless the film is already in your diary.</p>
          </fieldset>
          <div className="actions"><button className="btn btn--primary" disabled={busy} onClick={() => void run(() => todayService.answer(film.id, keep))} type="button">Answer</button><button className="btn btn--quiet" onClick={() => { setFilm(null); setAnswering(false); }} type="button">Cancel</button></div>
        </> : <>
          <FilmPicker label="Search for the film that answers the question" onChoose={setFilm} />
          <div className="actions"><button className="btn btn--quiet" onClick={() => setAnswering(false)} type="button">Cancel</button></div>
        </>}
      </section>}

      {!answering && daily.answers.length > 0 && <ul aria-label="What people chose" className="list list--flush">{daily.answers.map(group => <Group group={group} key={group.film.id} />)}</ul>}

      {!answering && daily.previous.answers.length > 0 && <section aria-label="Yesterday’s question" id="yesterday">
        <p className="label">Yesterday</p>
        <h2 className="question__prompt question__prompt--small">{daily.previous.question.prompt}</h2>
        <ul className="list list--flush">{daily.previous.answers.map(group => <Group group={group} key={group.film.id} />)}</ul>
      </section>}
    </div>}
  </div>;
}
