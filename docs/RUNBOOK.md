# Running Moodie

Written 2026-11-30. For the one person who looks after a running Moodie: what to check, what to do when something needs you, and what to do when something breaks. What exists and what is still missing across the whole product is in [COVERAGE.md](COVERAGE.md).

Nothing here has been used on a real deployment yet. The commands were run against a server started from the production build on a disposable database.

## Settings that matter once it is running

| Setting | What it does | Unset |
| --- | --- | --- |
| `OPERATOR_TOKEN` | Turns on the operator console. 32 characters or more. Treat it like a password. | No console |
| `ALERT_WEBHOOK_URL` | Where alerts are sent. A Slack or Discord incoming webhook works as it is. | Alerts only in the log |
| `MOODIE_JOBS=off` | Stops this server doing scheduled work. | It does the work |
| `MINIMUM_IOS_VERSION` | iPhone apps older than this are told to update and nothing else. | Every version is served |
| `MAINTENANCE_MESSAGE` | Every app shows this in place of an error. The console still works. | Normal service |
| `MINIMUM_AGE` | The age people confirm at sign-up. Never below 13. | 16 |
| `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` | Notifications on phones. | Nothing is sent; each row says why |

The others are in `.env.example`.

## The console

```
OPERATOR_TOKEN=…  MOODIE_API=https://your-server/api  node server/dist/scripts/ops.js overview
```

While developing: `npm --workspace server run ops -- overview`. It talks to the running server, so nothing is stopped. Every command that changes something asks for a reason, and the reason is kept (`ops log`).

| Command | For |
| --- | --- |
| `overview` | What needs you, how many people, whether scheduled work is keeping up, which settings are on |
| `reports` | What people have reported, with the words and who wrote them |
| `photo <response> [file]` | Save a reported response's photo to a file so it can be looked at. Looking is recorded. |
| `resolve <report> remove\|dismiss <why>` | Act on a report. Settles every open report about the same thing. |
| `restore person\|response\|comment <number> <why>` | Undo a removal or a restriction |
| `person <username\|email\|number>` | Look up an account. Looking is recorded, because it shows an email address. |
| `take-down <link>` | Close one recommendation link, so it opens nothing. `person <who>` lists a person's open links with their numbers and words: a link is the one thing of theirs readable without an account. |
| `restrict <who> <why>` | Hide a person from everyone and stop them posting. They can still manage or delete their account. |
| `sign-out <who> <why>` | End every session of an account |
| `recovery-code <who> <why>` | A new recovery code for someone locked out. Shown once. |
| `delete <who> <username again> <why>` | Delete an account at the person's request |
| `announce "<title>" "<words>" <why>` | Tell everyone something, in their list: a change to the terms, a planned interruption. Not for promotion. |
| `feedback`, `close <number> [note]` | What people wrote from inside the app |
| `metrics [days]` | The daily totals ([ANALYTICS.md](ANALYTICS.md)) |
| `jobs`, `run <job>` | Scheduled work and how the last run ended; run one now |

## Each day

1. `ops overview`. If it says "Nothing needs you", you are done.
2. **Reports first.** Apple expects a report to be acted on within 24 hours. `ops reports`, then `resolve` each one. Remove what breaks the guidelines; dismiss what does not. Everyone who reported it is told what was decided, without being told who or what. For a person who keeps doing it, `restrict`.
3. `ops feedback`, and `close` what you have read.

With `ALERT_WEBHOOK_URL` set you are told when a report arrives, so step 2 does not wait for you to look.

## Scheduled work

A running server does it itself. Nothing else has to be set up.

| Job | Every | Does |
| --- | --- | --- |
| `notifications` | 5 minutes | Reminders that came due, queued email, what each person should hear now, what is waiting to go to a phone |
| `upkeep` | 24 hours | The day's totals, then deleting what has passed its keeping time |

With more than one server, each asks the database before starting and only one runs a job. A run that fails alerts you and is tried again at its next time. A run whose server died is taken over after half an hour.

`ops jobs` shows the last run of each. "Has not run when it should have" means no server is doing the work: check that one is running without `MOODIE_JOBS=off`.

## When something is wrong

**Someone says "it failed".** A failure the server caused shows a reference in the app ("Reference 3fa9c2d41b77"). Search the logs for it: the line has the request, the account's number, the cause and where in the code. In production each log line is JSON. On the AWS stack the logs are in CloudWatch and kept for 14 days.

**Alert: "a request failed".** One line per failure is in the log under `request failed`. The same kind of alert is sent at most every five minutes; the next one says how many were held back.

**Alert: "the … job failed".** `ops jobs` shows the error. The usual causes are the push or email provider refusing, or the database being unreachable. `ops run <job>` tries again now.

**The database is unreachable.** `/api/health` answers 503 and the container's health check fails. Nothing is lost: requests fail until it is back. Check the database itself, then the server's network path to it.

**You need to stop everything for a while.** Set `MAINTENANCE_MESSAGE` and restart. Apps show your words. Unset it and restart to come back.

**A change to the server would break older iPhone apps.** Ship the new app first. When enough people have it, set `MINIMUM_IOS_VERSION` to it; older apps then show "Time to update" and nothing else. An app that is on phones cannot be recalled, so this is the only way to retire one.

**Someone is locked out** (no password, no recovery code). Check who they are by some other means, for example a reply from the email address on the account. Then `ops recovery-code <who> <how you checked>` and send them the code. They enter it on the recovery screen with a new password. Until email is connected this is the only way back in.

**Someone asks for their data.** They can download it themselves in Account. **Someone asks to be deleted** and cannot do it themselves: `ops delete`.

**An account has been taken over.** `ops sign-out`, then a new recovery code as above.

**Restoring from a backup.** The embedded database: stop the server, replace the data directory with the copy, start. PostgreSQL on AWS: `infra/aws/restore_probe.py` restores a snapshot into a separate instance and checks it. This was last tried in October 2026, before the schema grew. Try it again before real people depend on it.

## Releasing

1. Push. CI runs the tests on both databases, the production smoke test, the iPhone core, and builds the iPhone app.
2. Migrations run as their own step, with a role that owns the schema; the server refuses to start if they have not been applied. After new migrations, run the database bootstrap again so the server's role can use the new tables (`infra/aws/README.md`).
3. Start the new server. `ops overview` shows the release name and whether jobs are running.

## Not done

- Words are screened only against a short list of slurs (`server/src/services/screening.ts`); nothing looks at photos before they are shown.
- The only check from outside is a GitHub workflow (`.github/workflows/uptime.yml`) that asks the health address every fifteen minutes. It is off until there is a server: set the repository variable `MOODIE_HEALTH_URL` and switch its schedule on, as the file says. No status page.
- No second environment to try a release in.
- The console is a terminal tool. There are no charts.
- What the operator did is recorded without saying who, because there is one operator and one token.
