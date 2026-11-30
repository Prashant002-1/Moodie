# Notifications

Written 2026-11-29. What Moodie tells people, when, and why it is built this way. It follows [PHILOSOPHY.md](PHILOSOPHY.md) and replaces the notification rules in [ENGAGEMENT.md](ENGAGEMENT.md).

Method: a desk study of public sources read on the date above, then the system built from it. Apple's pages were read for their current text. "Not found" means it was looked for. Nothing here has been tried on real people.

Built on the server, with tests. The iPhone screens for it are written and have not been compiled ([ios/AppStore/TESTFLIGHT.md](../ios/AppStore/TESTFLIGHT.md)). The web does not use it yet.

## What the evidence says

- **Sending less wins over a year.** Meta sent only its most relevant notifications; use fell at first and ended higher ([Analytics at Meta](https://medium.com/@AnalyticsAtMeta/notifications-why-less-is-more-how-facebook-has-been-increasing-both-user-satisfaction-and-app-9463f7325e7d)). Twitter's best send/no-send policy sent 5.8% fewer and had an 8% higher open rate ([arXiv](https://arxiv.org/html/2202.08812)).
- **One gatekeeper for everything.** LinkedIn put every notification through one service that collects duplicates, caps volume and picks the time; complaints halved ([LinkedIn Engineering](https://www.linkedin.com/blog/engineering/messaging-notifications/air-traffic-controller-member-first-notifications-at-linkedin)).
- **Volume should follow where the person is.** Pinterest sets a budget per person by state: fewer to the dormant, more to people coming back ([Pinterest Engineering](https://medium.com/pinterest-engineering/user-state-based-notification-volume-optimization-7764118f73ff)). Its ranker also predicts who will switch notifications off ([Pinterest Engineering](https://medium.com/pinterest-engineering/nep-notification-system-and-relevance-a7fff21986c7)).
- **Something that happened beats something scheduled.** Notifications set off by an event are opened 14.4% of the time against 4.2% for broadcast ones ([Batch, 2025](https://batch.com/ressources/etudes/benchmark-notifications-push-crm-mobile)). A first-party comparison of "a person did something" with "we miss you": not found.
- **People accept notifications from people.** 62% of US adults find personal messages several times a day acceptable, 6% say so for promotions; when there are too many, 39% turn them all off ([YouGov, 2021](https://yougov.com/en-us/articles/36287-how-consumers-feel-about-push-notifications-2021)). The only frequency evidence is surveys like this one. A measured weekly limit: not found.
- **Almost nobody changes settings.** Fewer than 5% of Slack's users do ([Courier](https://www.courier.com/blog/slack-notifications-flowchart-strategy)). The defaults are the product.
- **Timing matters less than relevance.** Per-person timing raised opens 1.2% and daily use 0.1% in one randomised test (Kuaishou, via a secondary summary). Duolingo's choice of which reminder to send was worth more: +0.5% daily users ([Duolingo](https://research.duolingo.com/papers/yancey.kdd20.pdf)).
- **Opens are the wrong measure.** The honest test is holding some people back and comparing the days they use the app.

Apple's rules that shape this:

- Notifications must not be required, and must not be used for promotion without explicit opt-in and an in-app way out (guideline 4.5.4). No spam (4.5.3). ([App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/))
- "Avoid sending multiple notifications for the same thing, even if someone hasn't responded." ([Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/notifications))
- Time Sensitive is for something happening now or within the hour, and never for marketing ([HIG](https://developer.apple.com/design/human-interface-guidelines/managing-notifications)). Moodie has nothing that qualifies and does not use it.
- Passive notifications arrive without sound or lighting the screen. `relevance-score` decides what leads the scheduled summary ([Apple](https://developer.apple.com/documentation/usernotifications/generating-a-remote-notification)).
- A badge counts unread notifications and nothing else ([HIG](https://developer.apple.com/design/human-interface-guidelines/notifications)).
- A token Apple reports as gone (410) is dropped and never retried ([Apple](https://developer.apple.com/documentation/usernotifications/handling-notification-responses-from-apns)).

## What Moodie tells people

Every notification is a row in a list the person can read in the app, whether or not it reaches their phone.

| Category | What | Phone, by default | How it arrives |
| --- | --- | --- | --- |
| `direct` | Someone sent you a film. Someone told you how your pick landed. A message in that conversation. A reminder you set. Someone you sent a film to chose it for this evening and chose to tell you. | On, never capped | With sound |
| `reactions` | A follow ("You both wrote about Past Lives"). Likes, collected into one. A comment. | On, three a day | Quietly; a follow or a comment with sound |
| `circle` | Someone you follow wrote about a film that is waiting for you or that you saved. Friends answered today's question and you have not. | On | Quietly |
| `for_you` | A film through a person, with the reason ("You both felt melancholy after Past Lives"). A viewing from a year ago. | On | Quietly |
| `return` | After days away: what is actually waiting. | On | Quietly |

The web shows the same list behind its bell, with a dot when something is new (never a number, in either app), and the same switches and quiet hours under Account, Preferences. A choice made in one app is the choice in the other.

Each category has its own switch. Switching one off keeps it in the list and off the phone.

The words are read from the source each time a notification is shown or sent. Blocking someone, deleting a reply, unliking, or a response being removed by moderation changes or removes the notification at once. A spoiler's words are never put in one.

## The rules, in order

Before anything goes to a phone (`server/src/notifications/policy.ts`, a pure function with tests):

1. **Switched off** for that category, or for the account: not sent.
2. **In the app** in the last two minutes: not sent. They will see it.
3. **Already read** in the app: not sent.
4. **Caps.** Reactions: three a day. What Moodie plans on its own (`circle`, `for_you`, `return`): one a day and four a week. What a person addresses to you is never capped.
5. **Not being opened.** Three in a row from one category sent and ignored: that category waits three days. Five: two weeks. Seven: two months. One opened or read starts the count again. `direct` is exempt.
6. **Quiet hours**, 22:00 to 08:00 in the person's own timezone unless they change them: held and sent in the morning. A reminder they set for themselves goes at the time they chose.

A notification that is not sent keeps the reason on its row. Nothing is retried or re-sent.

## What Moodie plans on its own

The planner (`planner.ts`) runs for each person once a day, in the hour they usually open Moodie. That hour is learned from when they arrive; until it is known, 19:00. It is kept between 09:00 and 21:00. Without a timezone, nothing is planned.

What it considers depends on where the person is:

| Where they are | Means | What may be sent |
| --- | --- | --- |
| New | Joined, nothing in the diary | Once, about a day in: "Seen any of these?" with the films most written about |
| Starting | Fewer than three films, or follows nobody | Friends' answers to the question; a response about a film waiting for them; a memory |
| Settled | Three films and follows someone | The same, and after two quiet days a film through a person with the reason (at most one a week) |
| Away | Not seen for three days | One message at 3, 7, 14 and 30 days |
| Gone | Not seen for thirty days | Nothing after the fourth message |

**Asking someone back.** This changes the earlier rule "never ask anyone to come back". The rule now is: only with something real, and only four times. The message is the most concrete of what exists: films people sent that are waiting, then a response from someone they follow, then friends' answers to today's question, then a film through a person. The same thing is never said twice. If nothing real exists, nothing is sent. There is no "we miss you" and no count of days. After four unanswered messages Moodie stops until the person comes back on their own, and the count starts again the next time they leave.

## Measuring whether it helps

- Each row records sent, opened (came in through the notification) and read. Daily totals by kind are in [ANALYTICS.md](ANALYTICS.md).
- `NOTIFICATION_HOLDOUT_PERCENT` holds a fixed share of people back from everything the planner sends, so the days they use Moodie can be compared with everyone else's. It is 0 unless set: with few people the comparison says nothing.

## On the phone

- The payload carries the badge (the unread count), where to go (`moodie.link`), the interruption level and a relevance score. One notification per row: an update replaces the earlier one on the lock screen.
- The phone sends its timezone when it registers for notifications.
- Opening a notification tells the server, which is what rule 5 runs on.

## Email

Unchanged: three emails (a film was sent, a reminder came due, a reply), each with an unsubscribe link, and no email provider connected. Before one is connected, Gmail and Yahoo require SPF or DKIM, TLS and a spam rate under 0.3% from every sender, and one-click unsubscribe above 5,000 a day ([Google](https://support.google.com/mail/answer/81126?hl=en), [Yahoo](https://senders.yahooinc.com/best-practices/)). A weekly digest by email is the obvious next thing and is not built.

## To run it

A running server does this itself every five minutes: it plans, then sends what is due ([RUNBOOK.md](RUNBOOK.md)). Sending needs the four `APNS_` settings ([SERVICES_TO_CONNECT.md](SERVICES_TO_CONNECT.md)); without them every row says why it was not sent.

## Not done, and not known

- **Not run against Apple.** The payload is tested against a local stand-in for Apple's service, not the real one.
- **Communication notifications** (the sender's picture, breaking through the summary) fit a recommendation and a reply. They need a Notification Service Extension and an Intents donation, which have to be built in Xcode.
- **Buttons on a notification** ("Save for later"). Needs categories registered in the app.
- **The numbers are guesses.** Three a day, four a week, 3/7/14/30 days and the back-off steps come from reading, not from Moodie's own people. They are constants in `policy.ts`.
- **Whether Apple's summaries and priority sorting can be influenced.** Not found.
