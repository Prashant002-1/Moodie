import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { FilmSuggestion, enjoymentLabels, suggestionContext, suggestionPerson, suggestionStatus } from '../../types/suggestion';
import { imageUrl, releaseYear } from '../../utils/display';
import { personHue } from '../../utils/person';
import { Avatar } from '../common/Avatar';

/**
 * A recommendation as a note from a person: who it is from, the film, and
 * what they said, in their colour. This is Moodie's signature object.
 *
 * In a list it is only that. What can be done with it (watched, remind me, reply) and what became of it
 * are on its own page, one tap away: a list is for reading, not for bookkeeping (PHILOSOPHY.md, 12).
 * `compact` is the same note set small.
 */
export function RecommendationNote({ item, viewerId, compact = false, headingLevel = 3, page = false, preview = false, hideFilm = false, children }: {
  item: FilmSuggestion; viewerId: number; compact?: boolean; headingLevel?: 1 | 2 | 3;
  /** The note at the top of its own page: it links to the film and the page carries the next steps. */
  page?: boolean;
  /** The note while it is being written: nothing in it can be opened. */
  preview?: boolean;
  /** On the film's own page, where the poster and title are already shown. */
  hideFilm?: boolean;
  children?: ReactNode;
}) {
  const person = suggestionPerson(item, viewerId);
  const received = item.recipient_id === viewerId;
  const who = preview ? <strong className="who">{person}</strong> : <Link className="who" to={`/member/${encodeURIComponent(person)}`}>{person}</Link>;
  const poster = imageUrl(item.poster_path, compact ? 'w154' : 'w342');
  const Title = headingLevel === 1 ? 'h1' : headingLevel === 2 ? 'h2' : 'h3';
  const open = `/suggestions/${item.id}`, film = `/movie/${item.movie_id}`;
  const to = page ? film : open;
  const context = suggestionContext(item);
  const posterSize = `poster ${compact ? 'poster--sm' : 'poster--lg'}`;
  // On its own page the note says where the recommendation stands, once, in a sentence. Never as a row of steps.
  const state = !page ? null : item.archived ? 'Archived'
    : !received && item.progress === 'watched' ? `${item.recipient_username} has watched it.`
    : received && item.status === 'watched' ? suggestionStatus[item.status] : null;

  return <article className={`rec${compact ? ' rec--compact' : ''}${hideFilm ? ' rec--words' : ''}${preview ? ' rec--preview' : ''}${page ? ' rec--page' : ''}`} data-hue={personHue(person)}>
    {!hideFilm && (preview
      ? <span className={posterSize}>{poster && <img alt={`Poster for ${item.title}`} src={poster} />}</span>
      : <span className="poster-stamped">
        <Link className={posterSize} tabIndex={-1} to={to}>{poster && <img alt={`Poster for ${item.title}`} loading="lazy" src={poster} />}</Link>
        {/* Once the person it was for has answered, their verdict is on the film. */}
        {item.reply && <span aria-hidden="true" className="stamp stamp--tag">{enjoymentLabels[item.reply.enjoyment]}</span>}
      </span>)}
    <div className="rec__main">
      <p className="rec__from">
        <Avatar size="sm" to={null} username={person} />
        <span>{received
          ? item.origin === 'sent' ? <>{who} thought of you</> : <>Found through {who}</>
          : item.origin === 'sent' ? <>You thought of {who}</> : <>{who} found this through you</>}</span>
      </p>
      {!hideFilm && <Title className="rec__title">{preview ? item.title : <Link to={to}>{item.title}</Link>}{item.release_date && <> <span className="year">{releaseYear(item.release_date)}</span></>}</Title>}
      {(context || !preview) && <blockquote className="quote">{context}</blockquote>}
      {(state || (hideFilm && !page && !preview)) && <p className="rec__foot">
        {state && <span className="rec__state">{state}</span>}
        {hideFilm && !page && !preview && <Link className="link t-caption" to={open}>Open</Link>}
      </p>}
      {children}
    </div>
  </article>;
}
