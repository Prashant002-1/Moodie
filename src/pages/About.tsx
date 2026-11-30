import { Link, useParams } from 'react-router-dom';
import { useUser } from '../contexts/UserContext';
import { usePageTitle } from '../hooks/usePageTitle';

export default function About() {
  const { topic } = useParams();
  const { user } = useUser();
  const support = import.meta.env.VITE_SUPPORT_URL;
  const supportURL = typeof support === 'string' && /^(https:\/\/|mailto:)/.test(support) ? support : null;
  const title = topic === 'privacy' ? 'Privacy' : topic === 'terms' ? 'Terms of use' : topic === 'community' ? 'Community guidelines' : topic === 'credits' ? 'Credits' : 'Page not found';
  usePageTitle(title);
  return <article className="page page--narrow">
    <header className="page__head"><h1>{title}</h1>{user ? <Link className="link t-callout" to="/account?view=account">Account</Link> : <Link className="link t-callout" to="/">Home</Link>}</header>
    <div className="stack">
      {topic === 'privacy' ? <>
        <p>Moodie stores your account email, username, profile, film responses, selected feelings, saved films, and social activity to provide the service.</p>
        <p>New responses default to private. Private notes and photos are not shown to other people. Your selected feelings can help find connections with public responses to films you’ve both seen.</p>
        <p>Photos are optional and are not used for recommendations. A recommendation reply is separate from your diary: you choose the words and whether to share your feelings.</p>
        <p>If you make a link to a film for someone who is not on Moodie, whoever is given that link can read your username, the film and what you wrote for them, without an account. Nothing else of yours is shown, the link stops working after 60 days, and you can take it back sooner in Recommendations.</p>
        <p>Your browser session uses an HTTP-only cookie. Unsaved drafts stay in this browser, scoped to your account, until you save or discard them. Signing out leaves your draft available when you return to the same account. Clearing site data removes local drafts. Deleting your account also attempts to remove its draft from this browser.</p>
        <p>Moodie counts the days you use it, to know how many people do. If you agree in Account, Privacy, it also records which screens are opened and what gets used, never your words, films or the people you know. Say no there and nothing is counted, and what was held is deleted. Counted days and usage records are deleted after 13 months. None of it is used for advertising or shared with another company.</p>
        <p>You can download a file of everything Moodie holds about your account in Account, Privacy.</p>
        <p>You can edit or delete a response in Diary. Delete your account in Account to remove your account and associated content.</p>
      </> : topic === 'terms' ? <>
        <p className="t-caption muted">In effect from 30 November 2026.</p>
        <p>Moodie is a place to keep what films made you feel, and to pass films between people. By creating an account you agree to these terms.</p>
        <h2 className="t-headline">Who can use Moodie</h2>
        <p>You must be old enough to join, as stated when you sign up, and you must give a real email address that is yours. One person, one account. Keep your password and your recovery code to yourself.</p>
        <h2 className="t-headline">What you post</h2>
        <p>What you write and upload stays yours. You give Moodie permission to store it and to show it to the people you chose: only you for a private response, anyone on Moodie for a public one, and the person you sent it to for a recommendation or a reply. That permission ends when you delete the thing or your account.</p>
        <p>Only post what you have the right to share. Do not upload photos of other people without their agreement.</p>
        <h2 className="t-headline">How to behave</h2>
        <p>Follow the <Link className="link" to="/about/community">community guidelines</Link>. There is no tolerance for harassment, threats, hate, sexual content involving minors, or content that is illegal. You can report anything you see and block anyone. Reports are reviewed, and content that breaks the guidelines is removed. An account that breaks them may be restricted or closed.</p>
        <h2 className="t-headline">What Moodie may do</h2>
        <p>Moodie may remove content, restrict or close accounts that break these terms, and change or stop parts of the service. Where it is practical you will be told beforehand.</p>
        <h2 className="t-headline">Leaving</h2>
        <p>You can delete your account at any time in Account. Your diary, photos, recommendations and everything else tied to it are deleted with it. You can download a copy first in Account, Privacy.</p>
        <h2 className="t-headline">No promises</h2>
        <p>Moodie is offered as it is. It may be unavailable at times, and what people write on it is theirs, not Moodie’s. Film information comes from TMDB and may be wrong or incomplete.</p>
        <h2 className="t-headline">Changes to these terms</h2>
        <p>If these terms change in a way that matters, you will be told in the app before the change takes effect.</p>
      </> : topic === 'community' ? <>
        <p>Speak from your own experience. A film can mean something different to someone else.</p>
        <p>Harassment, threats, hate speech, sexual exploitation, graphic violence, spam, and sharing someone’s private information are not allowed. Only upload images you have the right to share.</p>
        <p>Report a response, comment, or person from their options menu. Reports are sent for review. Blocking removes content and prevents interaction in both directions. Unblocking does not restore follows.</p>
        <p>Content that breaks these guidelines may be removed. Accounts that repeatedly violate them may be restricted.</p>
      </> : topic === 'credits' && <>
        <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        <p><a className="link" href="https://www.themoviedb.org">The Movie Database</a></p>
      </>}
      {supportURL && <p><a className="link" href={supportURL}>Contact support</a></p>}
    </div>
  </article>;
}
