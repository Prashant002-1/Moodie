# Measuring how Moodie is used

Written 2026-11-29. What is measured, what a person can say about it, how long it is kept, and what Apple and the law expect. It is for understanding and improving the product. Advertising is not a purpose, nothing is shared with another company, and no third-party code is in the app.

**This is an engineering reading of public sources, not legal advice.** Have someone qualified check it before Moodie is offered in the EU or the UK, or to children. Sources were read on the date above; items marked *(secondary)* came through a summary and should be re-read before they are relied on.

## What is collected

| | What | For whom | Kept |
| --- | --- | --- | --- |
| **Totals** (`metrics_daily`) | Counts for a day: accounts, people active, retention, things made, what became of notifications. No row is about a person. | Everyone's rows are counted, except as below | Indefinitely |
| **Days used** (`active_days`) | One row for each day a person used Moodie, and on which app. Not what they did or how often. | Everyone who has not said no, and whose browser does not send the Global Privacy Control signal | 13 months |
| **Events** (`usage_events`) | What the app observed, from a closed list of twelve: a screen was viewed, a film through people was shown or saved, the daily question was opened, a film was chosen or passed in Tonight (which kind of source it came from, never which film). | Only people who said yes | 13 months |

An event can hold only fixed names and values from the list in `server/src/analytics/events.ts`. It cannot hold words a person wrote, a film, another person, a location or anything that identifies a device. A test fails if a field that could carry free text is added. The list is published in `docs/api/account.openapi.json`, and a test keeps the two the same.

The web app sends the same events as the iPhone app, under the same choice, and asks the same question on Home once a few films are in the diary.

Nothing is stored on the device for measuring. A "session" is a random string the app makes up each time it starts and keeps only in memory.

## The person's choice

`usage_analytics` on the account is `unset`, `on` or `off`.

- **Not asked yet (`unset`).** Days used are counted. Events are refused.
- **Yes (`on`).** Events are kept as well.
- **No (`off`).** Nothing is counted or kept. Saying no deletes the days and events already held. They are in no retention cohort.

The choice is made in the app and enforced on the server: an app that sends events for someone who has not agreed gets `recording: false` and nothing is stored.

Asking: once, after the first few days, in plain words with two equal buttons, and never again unless they open Settings. Not at first launch, and never as a condition of using anything.

## Why it is built this way

- **Days used without asking.** The server already receives every signed-in request; noting the day adds no access to the device. On that reading the ePrivacy consent rule does not apply and GDPR does, where measuring one's own service is a legitimate interest that a person can object to. Objecting is the `off` switch. A regulator saying outright that server-side logging is outside the rule: not found; the ICO says what matters is whether information on the device is stored or read ([ICO](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/what-are-storage-and-access-technologies)).
- **Events only with a yes.** The European Data Protection Board reads the rule widely enough to cover an app reporting to an endpoint ([EDPB guidelines 2/2023](https://www.edpb.europa.eu/system/files/documents/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf)). The UK's exception for statistics since February 2026 and France's for audience measurement both exclude records of individual people ([ICO](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/what-are-the-exceptions/), [CNIL](https://www.cnil.fr/fr/cookies-solutions-pour-les-outils-de-mesure-daudience)). Asking first is the one design that holds everywhere.
- **13 months.** CNIL's ceiling for measurement data is 25 months. Thirteen is enough to set a month beside the same month a year earlier.
- **Counted on the server where possible.** Client-side tracking loses 15 to 30% of events ([Mixpanel](https://docs.mixpanel.com/docs/what-to-track)). What a person made is counted from the tables that already hold it, which also means it is not collected twice.
- **A short, closed list.** About twenty events is the advice for a focused product ([Amplitude](https://amplitude.com/docs/get-started/select-events)); names are an object and what happened to it, never built at run time, and versioned instead of renamed ([PostHog](https://posthog.com/docs/product-analytics/best-practices)).

## What a person can do

| Right | How | Where |
| --- | --- | --- |
| See everything held | `GET /api/auth/export`: a JSON file of every table that names them | Settings |
| Object to measuring | `usage_analytics: off`, which also deletes | Settings |
| Delete everything | Delete account; every table cascades | Settings |
| Switch off notifications | Per category, by email, and for the phone | Settings |

The export is driven by the database schema: any table with a column pointing at a person is included. A test fails when a table is added that is neither included nor declared to hold nothing personal, so this cannot fall behind unnoticed. Left out on purpose: password and sign-in hashes, reports other people made about the person, and the names of people who have blocked them.

GDPR allows a month to answer a request and California 45 days; both are met by doing it at once.

## What is counted each day

Once a day a running server counts the last three days again (opens arrive late), stores them, and deletes what has passed its keeping time. `ops metrics` reads them ([RUNBOOK.md](RUNBOOK.md)). By hand: `npm --workspace server run upkeep:daily`, which also prints the last two weeks; `--days=30` recounts further back.

| Total | Meaning |
| --- | --- |
| `accounts.new`, `accounts.total` | |
| `active.day`, `.week`, `.month`, by app | People with a counted day |
| `active.stickiness` | Day over month |
| `active.five_days` | Share of the month's people here on five or more days |
| `retention.d1`, `.d7`, `.d30` | Of those who joined N days before and did not object, the share here on this day |
| `first_day.responded`, `.followed` | Of yesterday's newcomers, who wrote about a film or followed someone within 24 hours |
| `responses.created`, `recommendations.sent`, `.replied`, `follows.made`, `daily.answers`, … | What people made |
| `notifications.recorded`, `.sent`, `.opened`, `.read` by kind; `.not_sent` by reason; `.switched_off` by category | What became of each notification |
| `people.stage` | How many are new, starting, settled, away, gone |
| `measuring.choice` | How many said yes, no, or have not been asked |
| `holdout.active` | See [NOTIFICATIONS.md](NOTIFICATIONS.md) |

What to hold the numbers against, for a social app at the start ([a16z](https://a16z.com/do-you-have-lightning-in-a-bottle-how-to-benchmark-your-social-app/)): day 1 / 7 / 30 retention of 50 / 35 / 20% is acceptable and 70 / 50 / 30% is very good; day over month of 25% acceptable, 50% very good. The same source says the numbers mean little below a few thousand people and that a test group's run high.

## Apple

- **Tracking.** Apple means linking Moodie's data with other companies' data for advertising, or giving it to data brokers. Moodie does neither, so the tracking prompt is not shown and `NSPrivacyTracking` is false ([Apple](https://developer.apple.com/app-store/user-privacy-and-data-use/)).
- **The privacy label** must now include Product Interaction and Other Usage Data, linked to the person, for Analytics and App Functionality. The app's privacy manifest declares them.
- **Deleting the account** from inside the app is required (5.1.1(v)) and exists.

## If advertising is ever wanted

It is not a goal. It would be a separate purpose with its own yes, and none of the above could be reused for it without asking again. What it would need:

- Ads chosen from what is on the screen, with no other company's data, need nothing from Apple. A third-party ad kit that links data across companies needs the tracking prompt ([Apple](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files)).
- In the EU and UK, Google requires a certified consent platform for personalised ads ([Google](https://support.google.com/admob/answer/13554116?hl=en)). The measuring exceptions above do not cover advertising.
- In California, sharing for cross-context advertising needs an opt-out and the Global Privacy Control must be obeyed, above the law's size thresholds ([CPPA](https://cppa.ca.gov/pdf/oops.pdf)).
- No advertising in notifications (guideline 2.5.18).

## Not done, and not known

- **The apps do not send events yet.** The iPhone app has the question, the switch and the sender written; none of it has been compiled. The web has the switch and the download.
- **Children.** Settled on 2026-11-30: the minimum age is 16, which a person confirms at sign-up, so nothing is knowingly collected from anyone younger. US law requires a parent's consent before collecting from under-13s ([FTC rule](https://www.federalregister.gov/documents/2025/04/22/2025-05904/childrens-online-privacy-protection-rule)); 16 is also the default age of consent to data processing under EU law. The terms still have to say it in words a lawyer has read.
- **A privacy policy** in words for people. This file is the map it should be written from.
- **Where the data is held**, and transfers out of the EU. Depends on the hosting choice.
- **Which lawful basis a regulator would accept for counted days.** Legitimate interest is the usual reading. Not found stated by a regulator.
