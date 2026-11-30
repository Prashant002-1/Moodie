import { useCallback, useState } from 'react';
import { useUser } from '../../contexts/UserContext';
import { useResource } from '../../hooks/useResource';
import { apiError } from '../../services/apiClient';
import { NotificationCategory, NotificationPreferences, todayService } from '../../services/todayService';

const about: Record<NotificationCategory, [string, string]> = {
  direct: ['Sent to you', 'A film someone sends you, a reply to a film you sent, a message, and reminders you set.'],
  reactions: ['Follows, likes and comments', 'Someone follows you, likes a response or comments on it. Likes are collected, and at most three of these arrive in a day.'],
  circle: ['People you follow', 'Someone you follow writes about a film that is waiting for you, or people you follow answer the day’s question.'],
  for_you: ['Films through people', 'A film someone you trust loved, with the reason, and a memory from your own diary. At most one a day.'],
  return: ['When you have been away', 'What is waiting for you, after a few days without opening Moodie. It stops if you do not come back.'],
};
const hour = (value: number) => new Date(2026, 0, 1, value).toLocaleTimeString(undefined, { hour: 'numeric' });
const hours = Array.from({ length: 24 }, (_, index) => index);

/** What may be sent to the person's phone, and when not. The list in the app always holds everything. */
export function NotificationChoices() {
  const { user } = useUser();
  const load = useCallback((signal: AbortSignal) => todayService.preferences(signal), []);
  const found = useResource(`${user?.id}:notification-preferences`, load);
  const [changed, setChanged] = useState<NotificationPreferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const preferences = changed ?? found.data;
  const change = async (input: Parameters<typeof todayService.setPreferences>[0]) => {
    if (busy) return;
    setBusy(true); setError('');
    try { setChanged(await todayService.setPreferences(input)); }
    catch (caught) { setError(apiError(caught)); }
    finally { setBusy(false); }
  };
  if (found.error && !preferences) return <p className="status" role="alert">Your notification choices could not be loaded. <button className="link" onClick={found.refresh} type="button">Try again</button></p>;
  if (!preferences) return <div aria-hidden="true"><p className="skeleton skeleton--line" style={{ width: '40%' }} /><p className="skeleton skeleton--line" /><p className="skeleton skeleton--line" style={{ width: '70%' }} /></div>;
  const quiet = preferences.quiet, none = quiet.start === quiet.end;
  return <fieldset className="stack" disabled={busy}>
    <legend className="legend">On your phone</legend>
    <p className="hint">Everything below always appears in your notification list here. These decide what the iPhone app may also send to your phone.</p>
    {error && <p className="notice notice--error" role="alert">{error}</p>}
    <div className="stack stack--tight">{preferences.categories.map(category => <label className="check check--described" key={category.key}>
      <input checked={category.push} onChange={event => void change({ categories: { [category.key]: event.target.checked } })} type="checkbox" />
      <span><span className="strong">{about[category.key][0]}</span><span className="hint">{about[category.key][1]}</span></span>
    </label>)}</div>
    <div className="field">
      <span className="legend">Quiet hours</span>
      <div className="actions">
        <label className="check"><input checked={!none} onChange={event => void change({ quiet: event.target.checked ? { start: 22, end: 8 } : { start: 0, end: 0 } })} type="checkbox" />Hold notifications overnight</label>
        {!none && <><label className="sr-only" htmlFor="quiet-from">Quiet from</label><select className="select input--inline" id="quiet-from" onChange={event => void change({ quiet: { start: Number(event.target.value), end: quiet.end } })} value={quiet.start}>{hours.map(value => <option key={value} value={value}>{hour(value)}</option>)}</select>
          <span className="hint">to</span>
          <label className="sr-only" htmlFor="quiet-to">Quiet until</label><select className="select input--inline" id="quiet-to" onChange={event => void change({ quiet: { start: quiet.start, end: Number(event.target.value) } })} value={quiet.end}>{hours.filter(value => value !== quiet.start).map(value => <option key={value} value={value}>{hour(value)}</option>)}</select></>}
      </div>
      <p className="hint">Held until the hours end, in your own time{preferences.timezone ? ` (${preferences.timezone.replace(/_/g, ' ')})` : ''}. A reminder you set arrives when you asked for it.</p>
    </div>
  </fieldset>;
}
