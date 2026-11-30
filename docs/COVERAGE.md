# What a product like this needs, and what Moodie has

Written 2026-11-30. One person is building what a company would staff with a dozen roles. This is the list of those roles' work, checked against the repository, so that nothing is missing only because nobody was assigned to think of it.

**Has** means built and tested. **Partly** means the mechanism exists and something named is missing. **Missing** means nothing exists. The last column says when it starts to matter: for a TestFlight group of friends (**T**), for a public release (**P**), or later (**L**).

"This round" marks what was built on 2026-11-30 because of this list.

## 1. The product itself

| | State | | Notes |
| --- | --- | --- | --- |
| Diary, responses, feelings, verdicts | Has | T | |
| Recommendations with a reason, replies, conversations | Has | T | |
| Discovery through people | Has | T | [DISCOVERY.md](DISCOVERY.md) |
| Daily question, today, memories | Has, on both apps | T | [ENGAGEMENT.md](ENGAGEMENT.md). The web had none of this until this round. |
| Tonight: a few films to choose one from | This round | T | On the server, the web and the iPhone. [ENGAGEMENT.md](ENGAGEMENT.md) |
| The two apps looking and working alike | This round | T | Same navigation, same typefaces, both dark by default. The iPhone screens are photographed on a simulator in CI and kept as pictures. |
| Notifications | Has, not run against Apple | T | [NOTIFICATIONS.md](NOTIFICATIONS.md) |
| Search (films, people) | Has | T | |
| Television | Missing | P | Films only. Listed third in [IDENTITY.md](IDENTITY.md). |
| A recommendation someone can read without an account | This round | T | A link to one film with the sender's words. Read by anyone given it; kept by joining. On the server, the web and the iPhone. A messaging app's preview is drawn only where Moodie's own server sends the page, not on the Vercel build. |
| Import from Letterboxd | Missing | P | Gives a newcomer an archive on day one. |
| Home-screen widget, weekly ritual, yearly recap | Missing | L | From the engagement study. A widget needs Xcode. |
| iPad, Android | Missing | L | |

## 2. Accounts and identity

| | State | | Notes |
| --- | --- | --- | --- |
| Sign up, sign in, sign out, delete account | Has | T | |
| Password recovery | Partly | P | By a private code shown once at sign-up. **No recovery by email**: a person who loses both is locked out, and only the operator console can help them (this round). Needs an email provider. |
| Email verification | Missing | P | Anyone can sign up with someone else's address. Needs an email provider. |
| See and end other sessions | This round | T | |
| Stopping automated sign-ups | Partly | P | A limit of 40 attempts per address per 15 minutes. No email check and no challenge. |
| Sign in with Apple, passkeys, two-step sign-in | Missing | L | Not required while there is no third-party sign-in. Passkeys would remove the recovery problem. |
| Profile picture | Missing | L | A letter in a circle. |

## 3. Safety and moderation

| | State | | Notes |
| --- | --- | --- | --- |
| Report, block, restrict, remove | Has | T | |
| Limits on how much one person can do | Has | T | [DATABASE.md](DATABASE.md) |
| **A way to see and act on reports while the app is running** | This round | T | Before: a script that needed the server stopped. Apple expects reports acted on within 24 hours. |
| Being told when a report arrives | This round | T | An alert to a webhook the owner sets. |
| Telling the reporter what happened | This round | T | A quiet notification saying what was decided, and nothing about who or what. |
| Screening words before they are shown | This round, narrowly | T | Apple asks for a filter as well as reporting and blocking. A short list of slurs is refused in anything other people will read, never in a private entry. It is English only and will miss things; reports are for the rest. |
| Screening photos | Missing | P | Nothing looks at photos. The operator can look at a reported one. Needed before strangers can post them. |
| An appeal for someone restricted | Missing | P | They can still write to support. |

## 4. Legal and policy

| | State | | Notes |
| --- | --- | --- | --- |
| Privacy text in the app | Has | T | Describes what the code does. |
| **A public privacy policy at a web address** | Missing | T | The App Store requires the address. Text has to be the owner's. |
| **Terms of use, accepted at sign-up** | This round (draft) | T | Apple requires agreement to terms for apps with content from other people. The words are a draft for the owner to review. |
| **Minimum age, confirmed at sign-up** | Has | T | 16, confirmed by the owner on 2026-11-30. `MINIMUM_AGE` in configuration. |
| Community guidelines | Has | T | |
| Copyright complaints (a contact and a process) | Missing | P | People upload photos. |
| TMDB attribution | Has | T | Terms of use to be confirmed for a public release. |
| Where data is held, transfers, a named contact | Missing | P | Depends on hosting. |

## 5. Running it

| | State | | Notes |
| --- | --- | --- | --- |
| A server on the internet | Missing | T | The AWS stack exists and has never had the app uploaded. Waits on the owner's approval. |
| Container image, migrations, health check | Has | T | |
| **Scheduled work without a separate scheduler** | This round | T | Before: two commands that nothing ran, and that did not exist in the production image. |
| **Logs that can be searched, and a reference for each failure** | This round | T | Before: unstructured lines and no way to connect a person's report to a log entry. |
| **Being told when something breaks** | This round | T | Webhook alerts for failed jobs and server errors. The AWS stack already has alarms for health, memory, disk and CPU. |
| Checks on every push | This round | T | Including the first build of the iPhone app on a Mac. |
| Backups, and a restore that has been tried | Partly | T | Restore from a snapshot was tried on AWS in October. Not since the schema grew. |
| A written procedure for when things go wrong | This round | T | [RUNBOOK.md](RUNBOOK.md) |
| A second environment to try changes in | Missing | P | |
| Uptime checks from outside, a status page | Partly (this round) | P | A GitHub workflow that asks the health address every fifteen minutes is written and switched off until there is a server ([RUNBOOK.md](RUNBOOK.md)). No status page. |
| A limit on what it may cost | Missing | T | The AWS stack is planned at about $45 to $50 a month and has no budget alarm. One setting in AWS, the owner's. |
| Email delivery | Missing | P | Everything up to the provider is built. |
| Object storage for photos | Missing | P | Photos travel inside lists today. |

## 6. Supporting people

| | State | | Notes |
| --- | --- | --- | --- |
| **A way to send feedback from inside the app** | This round | T | The point of a TestFlight is to hear from people. |
| **Looking up an account to help someone** | This round | T | Operator console. |
| A support address | Missing | T | The App Store requires one. |
| Telling everyone something (a change to the terms, an interruption) | This round | T | `ops announce`. The draft terms promise this, so it had to exist. |
| Asking people to accept changed terms | Missing | P | The version each person accepted is kept; nothing asks again when it changes. |
| Help pages, common questions | Missing | P | |

## 7. Releasing the apps

| | State | | Notes |
| --- | --- | --- | --- |
| **Telling an old version of the app to update** | This round | T | Once an app is on phones it cannot be recalled. Without this, a change to the server breaks old copies silently. |
| **Maintenance mode** | This round | T | A message in place of errors while the server is being worked on. |
| App Store record, signing, screenshots, review notes | Missing | T | The owner's Apple account. [TESTFLIGHT.md](../ios/AppStore/TESTFLIGHT.md) |
| Crash reports from phones | Partly | T | TestFlight and Xcode collect them with no code. Nothing in the app. |
| Switching a feature on for some people | Partly | L | Only the notification holdout. |
| Asking for an App Store rating | Missing | L | |

## 8. Growing

| | State | | Notes |
| --- | --- | --- | --- |
| Links that open the app | Missing | P | Needs a domain and the owner's Apple team. |
| A preview when a link is pasted somewhere | Missing | P | Goes with the public recommendation page in section 1. |
| A page that says what Moodie is | Missing | P | The site is the app's sign-in screen. |
| Inviting someone | Missing | P | |
| App Store listing words and pictures | Missing | P | |

## 9. Quality

| | State | | Notes |
| --- | --- | --- | --- |
| Automated tests: server, web, iPhone core | Has | T | |
| The iPhone screens compiled | This round | T | CI builds the app on a Mac (Xcode 26.6) on every push. The first build found one screen the compiler could not type-check; it was split up and the build now succeeds. |
| The iPhone app run | This round | T | CI runs nine journeys on a simulator against a real server on every push, and they pass ([TESTFLIGHT.md](../ios/AppStore/TESTFLIGHT.md)). |
| The iPhone app looked at by a person | Missing | T | **Now the largest open risk.** Tests read what is on the screen, not how it is drawn. Nobody has seen the screens written since 2026-11-29. |
| Tests on a real phone | Missing | T | |
| Accessibility | Partly | P | Labels and focus were reviewed on the web. Not audited on the phone. |
| Other languages | Missing | L | English only; words are in the code. |
| Working without a connection | Partly | L | Drafts are kept. Nothing else is. |

## 10. Security

| | State | | Notes |
| --- | --- | --- | --- |
| Passwords, sessions, transport, rate limits | Has | T | [DATABASE.md](DATABASE.md) |
| Other people's responses readable only by people signed in | This round | T | Before, the API gave public responses, names and photos to anyone on the internet, though the apps always sign in and the terms say "anyone on Moodie". |
| What the web app's pages may load | This round | T | A content policy on every page: its own scripts, artwork from TMDB, nothing inline or third-party to run. Checked in a browser against a production build. |
| Known flaws in packages | This round | T | Six of seven fixed; CI fails on a critical one. The seventh needs a major upgrade of `zod`. |
| A record of what the operator did | This round | T | |
| Changing a secret (operator token, push key, database password) | Partly | P | Each is one setting and a restart. Nothing rotates them on a schedule. |
| An address for reporting a security problem | Missing | P | |
| A review by someone else | Missing | P | |

## 11. Knowing how it is going

| | State | | Notes |
| --- | --- | --- | --- |
| Counted use, retention, notification outcomes | Has | T | [ANALYTICS.md](ANALYTICS.md) |
| A place to read the numbers | Partly → this round | T | Printed by a daily job; now also in the operator console. No charts. |
| Trying two versions of something | Partly | L | The holdout only. |

## 12. Money

Not a goal now. Nothing is built: no payments, no advertising. If it becomes one, it brings its own list (purchases through Apple, receipts, refunds, tax).

## What only the owner can do

- Approve the upload to AWS and choose the public address.
- The Apple developer account, the app record, signing.
- The words of the privacy policy and the terms. (The minimum age is settled: 16, confirmed 2026-11-30.)
- A support address and a domain.
- The name, and the feeling vocabulary.
