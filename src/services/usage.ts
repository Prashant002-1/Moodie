import apiClient from './apiClient';
import type { components } from '../types/generated/account';

type Published = components['schemas']['UsageEvent'];
export type UsageName = Published['name'];
type PropertiesOf<Name extends UsageName> = Extract<Published, { name: Name }>['properties'];
interface Held { id: string; name: UsageName; at: string; properties: object }

// What the app tells the server about how it is used, only for someone who said yes.
// Nothing is kept between visits: a batch that could not be sent when the page closes is dropped.
const session = Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
const held: Held[] = [];
let on = false, timer = 0;

const newId = () => typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

async function flush() {
  window.clearTimeout(timer); timer = 0;
  if (!on || !held.length) return;
  const events = held.splice(0, 50);
  try {
    const answer = await apiClient.post<{ recording: boolean }>('/events', { session, events });
    // The choice was changed somewhere else: stop until the account says otherwise.
    if (answer.data.recording === false) { on = false; held.length = 0; }
  } catch { /* Measuring never gets in the way: what could not be sent is let go. */ }
}

export const usage = {
  /** Follow the account's choice. Anything held is dropped the moment the answer is not yes. */
  allow(allowed: boolean) { on = allowed; if (!allowed) { held.length = 0; window.clearTimeout(timer); timer = 0; } },
  log<Name extends UsageName>(name: Name, properties: PropertiesOf<Name>) {
    if (!on) return;
    held.push({ id: newId(), name, at: new Date().toISOString(), properties });
    if (held.length >= 20) void flush();
    else if (!timer) timer = window.setTimeout(() => void flush(), 15_000);
  },
  flush,
};
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flush(); });
