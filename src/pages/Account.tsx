import { NotificationChoices } from '../components/today/NotificationChoices';
import { FormEvent, useEffect, useState } from 'react';
import { useConfirm } from '../hooks/useConfirm';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useUser } from '../contexts/UserContext';
import { AccountSession, authService } from '../services/authService';
import { apiError } from '../services/apiClient';
import { ThemeChoice, readTheme, saveTheme } from '../utils/theme';
import AiModeChoice from '../components/account/AiModeChoice';
import { Avatar } from '../components/common/Avatar';
import { personHue } from '../utils/person';
import { usePageTitle } from '../hooks/usePageTitle';

// Four places, not eight: who you are, how Moodie behaves for you, what it holds, and the account itself.
type AccountView = 'profile' | 'preferences' | 'privacy' | 'account';
const views: [AccountView, string][] = [['profile', 'Profile'], ['preferences', 'Preferences'], ['privacy', 'Privacy'], ['account', 'Account']];
// Addresses that were tabs of their own once, and are still in emails and bookmarks.
const moved: Record<string, AccountView> = { appearance: 'preferences', notifications: 'preferences', ai: 'preferences', feedback: 'account', password: 'account' };
// Dark is Moodie's identity and the default, so it comes first.
const themes: [ThemeChoice, string][] = [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']];
const feedbackKinds: ['problem' | 'idea' | 'other', string][] = [['problem', 'Something is wrong'], ['idea', 'An idea'], ['other', 'Something else']];
const usageChoices: ['on' | 'off', string][] = [['on', 'Yes'], ['off', 'No']];

export default function Account() {
  const confirm = useConfirm();
  const { user, updateProfile, setAiMode, setEmailNotifications, setUsageAnalytics, signOut, deleteAccount } = useUser();
  usePageTitle('Account');
  const navigate = useNavigate();
  // An email's "turn these off" link opens Account on its tab: /account?view=notifications.
  // The open tab lives in the address, so a reload or Back returns to it.
  const [params, setParams] = useSearchParams();
  const asked = params.get('view') ?? '';
  const view: AccountView = views.find(([tab]) => tab === asked)?.[0] ?? moved[asked] ?? 'profile';
  const setView = (tab: AccountView) => setParams(tab === 'profile' ? {} : { view: tab }, { replace: true });
  const [bio, setBio] = useState(user?.bio || '');
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const run = async (work: () => Promise<void>, success: string) => {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(success); }
    catch (caught) { setError(apiError(caught)); }
    finally { setBusy(false); }
  };
  const savePassword = (event: FormEvent) => {
    event.preventDefault();
    if (password !== confirmation) { setError('Passwords do not match.'); return; }
    void run(async () => { await authService.password(currentPassword, password); setPassword(''); setConfirmation(''); setCurrentPassword(''); }, 'Password changed. Other sessions have been signed out.');
  };
  const downloadData = async () => {
    const url = URL.createObjectURL(await authService.exportData());
    const link = Object.assign(document.createElement('a'), { href: url, download: `moodie-${user?.username ?? 'account'}.json` });
    document.body.append(link); link.click(); link.remove();
    URL.revokeObjectURL(url);
  };
  // Feedback: what kind of thing it is, and the words. Sent to the people who make Moodie.
  const [feedbackKind, setFeedbackKind] = useState<'problem' | 'idea' | 'other'>('problem');
  const [feedbackText, setFeedbackText] = useState('');
  const sendFeedback = (event: FormEvent) => {
    event.preventDefault();
    if (!feedbackText.trim()) return;
    void run(async () => { await authService.feedback({ kind: feedbackKind, message: feedbackText.trim(), screen: 'account' }); setFeedbackText(''); }, 'Thank you. It has been sent.');
  };
  // Where this account is signed in. Loaded when the tab is opened.
  const [sessions, setSessions] = useState<AccountSession[] | null>(null);
  useEffect(() => {
    if (view !== 'account') return;
    let current = true;
    authService.sessions().then(found => { if (current) setSessions(found); }).catch(() => { if (current) setSessions([]); });
    return () => { current = false; };
  }, [view]);
  const endSession = (which: number | 'others') => void run(async () => { await authService.endSession(which); setSessions(await authService.sessions()); },
    which === 'others' ? 'Signed out everywhere else.' : 'That session is signed out.');
  const appName = (app: string | null) => !app ? 'An app' : app.startsWith('ios') ? `iPhone app${app.includes('/') ? ` ${app.split('/')[1]}` : ''}` : app === 'web' ? 'A web browser' : 'Another app';
  const chooseTheme = (choice: ThemeChoice) => { saveTheme(choice); setTheme(choice); };
  return <section className="page page--narrow stack">
    <header className="page__head page__head--bar" style={{ marginBottom: 0 }}><h1>Account</h1>
      <button className="btn btn--quiet btn--small" disabled={busy} type="button" onClick={() => void run(async () => { await signOut(); navigate('/signin', { replace: true }); }, '')}>Sign out</button></header>
    <div className="tabs" role="group" aria-label="Account views">{views.map(([tab, label]) => <button key={tab} aria-pressed={view === tab} onClick={() => { setView(tab); setError(''); setNotice(''); }} type="button">{label}</button>)}</div>
    {error && <p className="notice notice--error" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {view === 'profile' && <form className="stack" onSubmit={event => { event.preventDefault(); void run(() => updateProfile(bio), 'Profile saved.'); }}>
      {user && <div className="account__who" data-hue={personHue(user.username)}>
        <Avatar size="lg" to={null} username={user.username} />
        <div className="row__main">
          <p className="who">@{user.username}</p>
          <p className="t-caption"><Link className="link" to={`/member/${user.username}`}>Your public profile</Link></p>
        </div>
      </div>}
      <div className="field"><label htmlFor="account-bio">Public bio</label><textarea className="textarea" id="account-bio" maxLength={240} value={bio} onChange={event => setBio(event.target.value)} />{bio.length > 200 && <span className="field__hint">{bio.length} / 240</span>}</div>
      <div className="actions"><button className="btn btn--primary" disabled={busy} type="submit">{busy ? 'Saving' : 'Save profile'}</button></div>
    </form>}
    {view === 'preferences' && <div className="stack stack--loose">
      <fieldset>
        <legend className="t-headline">Appearance</legend>
        <div className="options options--inline" style={{ marginTop: 'var(--m-space-3)' }}>{themes.map(([choice, label]) => <label className="option option--compact" key={choice}>
          <input checked={theme === choice} name="theme" onChange={() => chooseTheme(choice)} type="radio" value={choice} /><span className="option__title">{label}</span>
        </label>)}</div>
      </fieldset>
      <section aria-labelledby="account-notifications" className="stack stack--tight">
        <h2 className="t-headline" id="account-notifications">Notifications</h2>
        <NotificationChoices />
        <label className="check"><input checked={user?.email_notifications ?? true} disabled={busy} type="checkbox"
          onChange={event => { const on = event.target.checked; void run(() => setEmailNotifications(on), on ? 'Email notifications are on.' : 'Email notifications are off.'); }} />Email me when someone recommends a film, replies, or a reminder comes due</label>
        <p className="hint">Moodie is not sending emails yet. Your choice is kept for when it does.</p>
      </section>
      <AiModeChoice disabled={busy} legend="Choose how Moodie works" value={user?.ai_mode ?? null}
        onChange={mode => { if (mode !== user?.ai_mode) void run(() => setAiMode(mode), mode === 'on' ? 'AI is on for your account.' : 'AI is off for your account.'); }} />
    </div>}
    {view === 'privacy' && <div className="stack">
      <fieldset disabled={busy}>
        <legend className="t-headline">May Moodie measure how you use it?</legend>
        <p className="secondary t-callout">Which screens are opened and what gets used, so we can see what works. Never your words, the films you choose, or anyone you know. It is not used for advertising and not shared with anyone.</p>
        <div className="options options--inline" style={{ marginTop: 'var(--m-space-3)' }}>{usageChoices.map(([choice, label]) => <label className="option option--compact" key={choice}>
          <input checked={user?.usage_analytics === choice} name="usage" type="radio" value={choice}
            onChange={() => void run(() => setUsageAnalytics(choice), choice === 'on' ? 'Thank you. Measuring is on.' : 'Measuring is off, and what was held has been deleted.')} /><span className="option__title">{label}</span>
        </label>)}</div>
        <p className="hint" style={{ marginTop: 'var(--m-space-3)' }}>{user?.usage_analytics === 'off' ? 'Nothing is counted for your account.' : 'Until you say no, Moodie counts the days you use it, and nothing else unless you say yes.'}</p>
      </fieldset>
      <div className="section stack stack--tight">
        <header className="section__head"><h2>Your data</h2></header>
        <p className="secondary t-callout">A file with everything Moodie holds about your account.</p>
        <div className="actions"><button className="btn btn--secondary" disabled={busy} type="button" onClick={() => void run(downloadData, 'Your file has been downloaded.')}>Download my data</button><Link className="link" to="/about/privacy">How Moodie handles your data</Link></div>
      </div>
      <p><Link className="link" to="/account/blocked">Blocked people</Link></p>
    </div>}
    {view === 'account' && <>
      <ul className="list list--flush">
        <li className="row__main"><span className="t-caption muted">Email</span><span className="truncate">{user?.email}</span></li>
        <li className="row__main"><span className="t-caption muted">Username</span><span className="truncate">@{user?.username}</span></li>
        <li><nav aria-label="About Moodie" className="actions"><Link className="link" to="/about/privacy">Privacy</Link><Link className="link" to="/about/terms">Terms</Link><Link className="link" to="/about/community">Community guidelines</Link><Link className="link" to="/about/credits">Credits</Link></nav></li>
      </ul>
      <section className="section stack stack--tight" aria-labelledby="account-sessions">
        <header className="section__head"><h2 id="account-sessions">Where you’re signed in</h2></header>
        {sessions === null ? <p className="secondary t-callout">Loading…</p> : <ul className="list list--flush">
          {sessions.map(session => <li className="row__main" key={session.id}>
            <span>{appName(session.app)}{session.current && <span className="muted"> · this one</span>}</span>
            <span className="actions"><span className="t-caption muted">Signed in {new Date(session.signed_in_at).toLocaleDateString()}</span>
              {!session.current && <button className="link" disabled={busy} type="button" onClick={() => endSession(session.id)}>Sign out<span className="sr-only"> {appName(session.app)}, signed in {new Date(session.signed_in_at).toLocaleDateString()}</span></button>}</span>
          </li>)}
        </ul>}
        {sessions !== null && sessions.length > 1 && <div className="actions"><button className="btn btn--secondary" disabled={busy} type="button" onClick={() => endSession('others')}>Sign out everywhere else</button></div>}
      </section>
      {/* Rarely wanted, so each is closed until someone opens it. */}
      <details className="disclosure" open={asked === 'password'}><summary>Change password</summary>
        <form className="stack" onSubmit={savePassword}>
          <div className="field"><label htmlFor="account-current-password">Current password</label><input className="input" id="account-current-password" required type="password" autoComplete="current-password" maxLength={128} value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></div>
          <div className="field"><label htmlFor="account-new-password">New password</label><input aria-describedby="account-new-password-hint" className="input" id="account-new-password" required type="password" autoComplete="new-password" minLength={10} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} /><span className="field__hint" id="account-new-password-hint">At least 10 characters.</span></div>
          <div className="field"><label htmlFor="account-confirm-password">Confirm password</label><input className="input" id="account-confirm-password" required type="password" autoComplete="new-password" maxLength={128} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></div>
          <div className="actions"><button className="btn btn--primary" disabled={busy} type="submit">Change password</button></div>
        </form>
      </details>
      <details className="disclosure" open={asked === 'feedback'}><summary>Tell us something</summary>
        <form className="stack" onSubmit={sendFeedback}>
          <fieldset disabled={busy}>
            <legend className="sr-only">What kind of thing is it?</legend>
            <p className="secondary t-callout">It goes to the people who make Moodie, with your username and which app you sent it from.</p>
            <div className="options options--inline" style={{ marginTop: 'var(--m-space-3)' }}>{feedbackKinds.map(([kind, label]) => <label className="option option--compact" key={kind}>
              <input checked={feedbackKind === kind} name="feedback-kind" onChange={() => setFeedbackKind(kind)} type="radio" value={kind} /><span className="option__title">{label}</span>
            </label>)}</div>
          </fieldset>
          <div className="field"><label htmlFor="account-feedback">What would you like to say?</label>
            <textarea className="input" id="account-feedback" maxLength={4000} required rows={6} value={feedbackText} onChange={event => setFeedbackText(event.target.value)} /></div>
          <div className="actions"><button className="btn btn--primary" disabled={busy || !feedbackText.trim()} type="submit">Send</button></div>
        </form>
      </details>
      <details className="disclosure"><summary>Delete account</summary>
        <form className="stack" onSubmit={event => { event.preventDefault(); void confirm({ title: 'Delete your account?', body: 'Your diary, photos, saved films, follows, likes and comments are permanently deleted. This cannot be undone.', action: 'Delete account' }).then(ok => { if (ok) void run(async () => { await deleteAccount(deletePassword); navigate('/account-deleted', { replace: true }); }, ''); }); }}>
          <p className="secondary t-callout">This permanently removes your diary, photos, saved films, and social activity.</p>
          <div className="field"><label htmlFor="account-delete-password">Confirm with your password</label><input className="input" id="account-delete-password" type="password" autoComplete="current-password" required maxLength={128} value={deletePassword} onChange={event => setDeletePassword(event.target.value)} /></div>
          <div className="actions"><button className="btn btn--secondary" disabled={busy} type="submit">Delete my account</button></div>
        </form>
      </details>
    </>}
    <p className="t-caption muted" style={{ marginTop: 'var(--m-space-6)' }}>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
  </section>;
}
