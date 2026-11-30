/**
 * The operator console, from a terminal. It talks to a running server, so nothing has to be stopped.
 *
 *   OPERATOR_TOKEN=…  MOODIE_API=https://your-server/api  node server/dist/scripts/ops.js <command>
 *   (while developing: npm --workspace server run ops -- <command>; MOODIE_API defaults to http://127.0.0.1:3001/api)
 *
 *   overview                               what needs you, and whether the server is doing its work
 *   reports                                what people have reported
 *   resolve <report> remove|dismiss <why>  act on a report (and every other open report about the same thing)
 *   photo <response> [file]                save a reported response's photo to a file, to look at it
 *   restore person|response|comment <number> <why>    undo a removal or a restriction
 *   person <username|email|number>         look up an account
 *   take-down <link>                       close one recommendation link (numbers are listed by `person`)
 *   restrict <who> <why>                   hide a person from everyone and stop them posting
 *   sign-out <who> <why>                   end every session of an account
 *   recovery-code <who> <why>              give a locked-out person a new recovery code (check who they are first)
 *   delete <who> <username again> <why>    delete an account at the person's request
 *   announce "<title>" "<words>" <why>     tell everyone something (a change to the terms, an interruption)
 *   feedback [closed]                      what people have written to you
 *   close <feedback> [note]                mark feedback as dealt with
 *   metrics [days]                         the daily totals
 *   jobs                                   scheduled work, and how the last run of each ended
 *   run <job>                              run a job now
 *   log                                    what has been done through this console
 */
const base = (process.env.MOODIE_API || 'http://127.0.0.1:3001/api').replace(/\/$/, '');
const token = process.env.OPERATOR_TOKEN || '';

async function call(path: string, body?: unknown) {
  const response = await fetch(`${base}/operator${path}`, { method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${token}`, 'X-Moodie-Request': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => ({})) as Record<string, any>;
  if (response.status === 404 && !path.startsWith('/responses/') && !path.startsWith('/people') && !path.startsWith('/links/') && !path.startsWith('/reports/') && !path.startsWith('/feedback/') && !path.startsWith('/restore') && !path.startsWith('/jobs/')) {
    throw new Error('The server has no operator console. Set OPERATOR_TOKEN (32 characters or more) on the server and restart it.');
  }
  if (!response.ok) throw new Error(data.error || `The server answered ${response.status}.`);
  return data;
}
const when = (value: string | null) => value ? new Date(value).toISOString().replace('T', ' ').slice(0, 16) : 'never';
const table = (rows: (string | number | null)[][]) => {
  if (!rows.length) return;
  const widths = rows[0].map((_, column) => Math.max(...rows.map(row => String(row[column] ?? '').length)));
  for (const row of rows) console.log(row.map((cell, column) => String(cell ?? '').padEnd(widths[column])).join('  ').trimEnd());
};
const need = (value: string | undefined, what: string) => { if (!value) throw new Error(`Say ${what}. Run with no command to see how.`); return value; };

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === 'help') { console.log('Commands: overview, reports, resolve, photo, restore, announce, person, take-down, restrict, sign-out, recovery-code, delete, feedback, close, metrics, jobs, run, log.\nSee the top of server/src/scripts/ops.ts or docs/RUNBOOK.md.'); return; }
  if (!token) throw new Error('Set OPERATOR_TOKEN to the token configured on the server.');
  switch (command) {
    case 'overview': {
      const o = await call('/overview');
      console.log(o.needs_you.length ? `Needs you:\n${o.needs_you.map((line: string) => `  - ${line}`).join('\n')}` : 'Nothing needs you.');
      console.log(`\nAccounts ${o.accounts.total} (${o.accounts.joined_today} today, ${o.accounts.joined_this_week} this week). Active ${o.active.today} today, ${o.active.this_week} this week.`);
      console.log(`Reports open ${o.reports.open}. Feedback open ${o.feedback.open}. Restricted ${o.moderation.people_restricted}, removed ${o.moderation.things_removed}.`);
      console.log(`Phones reachable ${o.phones.people_reachable}, notifications waiting ${o.phones.notifications_waiting}.\n`);
      table([['job', 'last started', 'ended', 'result'], ...o.jobs.map((job: any) => [job.job, when(job.last_started), job.ok === null ? '-' : job.ok ? 'ok' : 'FAILED', job.error ?? job.summary ?? ''])]);
      console.log(`\nRelease ${o.settings.release}. Minimum iPhone version ${o.settings.minimum_ios_version ?? 'not set'}. Maintenance ${o.settings.maintenance ? `ON: ${o.settings.maintenance}` : 'off'}.`);
      console.log(`Alerts ${o.settings.alerts ? 'on' : 'OFF (set ALERT_WEBHOOK_URL)'}. Push ${o.settings.push ? 'connected' : 'not connected'}. Jobs run on this server: ${o.settings.jobs_here ? 'yes' : 'no'}. Minimum age ${o.settings.minimum_age}.`);
      break;
    }
    case 'reports': {
      const { reports } = await call('/reports');
      if (!reports.length) { console.log('No open reports.'); break; }
      for (const r of reports) console.log(`#${r.id}  ${when(r.created_at)}  ${r.target_kind} ${r.target_id} by ${r.about ?? '(gone)'}  reported by ${r.reporter} for ${r.reason}${r.reports > 1 ? ` (${r.reports} reports)` : ''}${r.has_photo ? '  [has a photo]' : ''}\n    ${r.details ? `They said: ${r.details}\n    ` : ''}It says: ${JSON.stringify(r.reported_text ?? '')}\n`);
      break;
    }
    case 'resolve': {
      const action = need(rest[1], 'remove or dismiss');
      const done = await call(`/reports/${need(rest[0], 'the report number')}/resolve`, { action, reason: need(rest.slice(2).join(' '), 'why') });
      console.log(`${action === 'remove' ? 'Removed' : 'Left in place'}: ${done.kind} ${done.id}. ${done.settled} report${done.settled === 1 ? '' : 's'} settled.`);
      break;
    }
    case 'photo': {
      const { data_url } = await call(`/responses/${need(rest[0], 'the response number')}/photo`);
      const found = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(data_url));
      if (!found) throw new Error('The photo is not stored in a form this tool can save.');
      const file = rest[1] || `response-${rest[0]}.${found[1] === 'jpeg' ? 'jpg' : found[1]}`;
      await (await import('fs/promises')).writeFile(file, Buffer.from(found[2], 'base64'), { mode: 0o600 });
      console.log(`Saved to ${file}. Delete it when you have looked.`);
      break;
    }
    case 'restore': await call('/restore', { kind: need(rest[0], 'person, response or comment'), id: Number(need(rest[1], 'the number')), reason: need(rest.slice(2).join(' '), 'why') }); console.log('Restored.'); break;
    case 'person': {
      const { person, restricted, counts, open_links: links = [] } = await call(`/people/${encodeURIComponent(need(rest[0], 'a username, email or number'))}`);
      console.log(`${person.username} (#${person.id})  ${person.email}\nJoined ${when(person.created_at)}, last here ${when(person.last_active_at)}${person.timezone ? `, ${person.timezone}` : ''}.`);
      console.log(restricted ? `RESTRICTED since ${when(restricted.created_at)}: ${restricted.reason}` : 'Not restricted.');
      console.log(`Terms ${person.terms_version ?? 'not accepted (joined before they were asked)'}. Measuring: ${person.usage_analytics}. Email ${person.email_notifications ? 'on' : 'off'}, phone ${person.push_notifications ? 'on' : 'off'}.`);
      table(Object.entries(counts).map(([name, n]) => [name.replace(/_/g, ' '), n as number]));
      if (links.length) { console.log('\nOpen links (readable by anyone who has one):'); table(links.map((link: any) => [`#${link.id}`, link.film, `read ${link.opened}, kept ${link.accepted}`, link.reason.replace(/\s+/g, ' ').slice(0, 80)])); }
      break;
    }
    case 'take-down': { const result = await call(`/links/${need(rest[0], 'the link number, from `person`')}/take-down`, {}); console.log(`Link #${result.taken_down} opens nothing now.`); break; }
    case 'restrict': case 'sign-out': case 'recovery-code': {
      const result = await call(`/people/${encodeURIComponent(need(rest[0], 'who'))}/${command}`, { reason: need(rest.slice(1).join(' '), 'why') });
      console.log(command === 'restrict' ? `${result.username} is restricted.` : command === 'sign-out' ? `${result.username}: ${result.sessions_ended} sessions ended.`
        : `New recovery code for ${result.username}, shown once:\n\n  ${result.recovery_code}\n\nThey enter it on the recovery screen with a new password.`);
      break;
    }
    case 'delete': {
      const result = await call(`/people/${encodeURIComponent(need(rest[0], 'who'))}/delete`, { confirm: need(rest[1], 'the username again'), reason: need(rest.slice(2).join(' '), 'why') });
      console.log(`${result.username}'s account and everything in it is deleted.`);
      break;
    }
    case 'announce': { const result = await call('/announce', { title: need(rest[0], 'a title'), body: need(rest[1], 'the words'), reason: need(rest.slice(2).join(' '), 'why') }); console.log(`${result.people} people will see it in their list.`); break; }
    case 'feedback': {
      const { feedback } = await call(`/feedback?status=${rest[0] === 'closed' ? 'closed' : 'open'}`);
      if (!feedback.length) { console.log('Nothing here.'); break; }
      for (const f of feedback) console.log(`#${f.id}  ${when(f.created_at)}  ${f.kind} from ${f.username}  (${[f.context.platform, f.context.version, f.context.screen].filter(Boolean).join(' ')})\n    ${f.message.replace(/\n/g, '\n    ')}${f.note ? `\n    Note: ${f.note}` : ''}\n`);
      break;
    }
    case 'close': await call(`/feedback/${need(rest[0], 'the feedback number')}/close`, { note: rest.slice(1).join(' ') }); console.log('Closed.'); break;
    case 'metrics': {
      const { days } = await call(`/metrics?days=${Number(rest[0]) || 14}`);
      const pick = ['accounts.new', 'active.day', 'active.week', 'active.month', 'retention.d1', 'retention.d7', 'recommendations.sent', 'recommendations.replied', 'daily.answers'];
      table([['day', ...pick], ...Object.entries(days as Record<string, Record<string, number>>).map(([day, totals]) => [day, ...pick.map(key => totals[key] === undefined ? '-' : key.startsWith('retention') ? `${Math.round(totals[key] * 100)}%` : Math.round(totals[key]))])]);
      break;
    }
    case 'jobs': { const { jobs } = await call('/jobs'); table([['job', 'every', 'last started', 'result', ''], ...jobs.map((job: any) => [job.job, `${job.every_minutes} min`, when(job.last_started), job.ok === null ? '-' : job.ok ? 'ok' : 'FAILED', job.error ?? job.summary ?? ''])]); break; }
    case 'run': { const result = await call(`/jobs/${need(rest[0], 'which job')}/run`, {}); console.log(result.ran ? (result.ok ? `Done: ${result.summary}` : `Failed: ${result.error}`) : 'Another server is running that job now.'); break; }
    case 'log': { const { log } = await call('/log'); table(log.map((row: any) => [when(row.created_at), row.action, row.target_kind ? `${row.target_kind} ${row.target_id ?? ''}` : '', row.detail.reason ?? row.detail.note ?? row.detail.job ?? ''])); break; }
    default: throw new Error(`There is no command "${command}". Run with no command to see the list.`);
  }
}
main().catch(error => { console.error((error as Error).message); process.exitCode = 1; });
