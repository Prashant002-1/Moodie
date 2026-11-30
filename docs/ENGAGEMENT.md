# Why someone opens Moodie again

Written 2026-11-29. A desk study of what brings people back to comparable consumer apps, and what Moodie builds from it. It follows [PHILOSOPHY.md](PHILOSOPHY.md): no streaks, no guilt counters, no leaderboards, and a nudge only when it carries a person and a reason.

Method: public sources read on the date above. This is not a survey and nothing was tested inside the apps. Figures marked *(excerpt)* came from a search excerpt of the cited page and should be checked before they are quoted anywhere. "Not found" means it was looked for.

## The problem

People watch a film or two a week. A film diary on its own gives no reason to open an app on the other five days. Every app in this category that gets frequent opens gets them from somewhere else.

## What the evidence says

- **Nobody in this category publishes daily use.** Letterboxd's daily and monthly actives are not found; the one engagement figure is about 40 minutes per visitor per month, from 2022 ([Yahoo/Deadline](https://ca.news.yahoo.com/letterboxd-story-film-lovers-film-201022631.html)). Goodreads, Beli and Strava: not found.
- **The apps with disclosed daily use are built on a friend's presence, not on logging.** Airbuds reports 1.5M daily launches on 5M monthly users, with a home-screen widget at its centre ([TechCrunch](https://techcrunch.com/2025/09/17/airbuds-is-the-music-social-network-apple-and-spotify-wish-they-had-built/)). Locket is the same shape.
- **Between logs, people read each other.** In a survey of 83 Manchester students, all but one read other people's Letterboxd reviews and 77 follow friends; some avoid writing because they do not feel "clever or funny enough" ([The Mancunion](https://mancunion.com/2026/05/29/letterboxd-student-habits-and-opinions/)). A small sample, but it matches what Beli users say: "I just love to stalk my friends and see where they're going" ([Food Network](https://www.foodnetwork.com/fn-dish/news/beli-app-trend)).
- **Hearing back makes people post again.** A Facebook field experiment found that feedback from peers causes continued posting ([PNAS](https://pmc.ncbi.nlm.nih.gov/articles/PMC4941475)).
- **A daily prompt scales, then decays.** BeReal's US monthly users fell from a 3.7M peak to about 3M within a year by Similarweb's estimate, and Gas went from 1M daily users to shutdown in about 13 months ([TechCrunch](https://techcrunch.com/2023/09/29/bereal-pushes-back-at-report-that-its-losing-steam-says-it-now-has-25m-daily-users), [TechCrunch](https://techcrunch.com/2023/10/19/discord-kills-gas-anonymous-compliments-app-bought-nine-months-ago)). A study of 333 BeReal users blames performative posting and feature creep ([Northumbria](https://researchportal.northumbria.ac.uk/en/publications/the-rise-and-fall-of-bereal-values-of-and-motivations-for-disenga/)).
- **A weekly ritual has current support.** More than a quarter of Locket's active users post its Sunday "Rollcall" each week, by the company's account ([TechCrunch](https://techcrunch.com/2025/11/03/lockets-social-app-is-picking-up-steam-with-gen-alpha/)). One app, self-reported.
- **Memories work once there is an archive.** Facebook reported 90M people a day using Memories in 2018 ([Meta](https://about.fb.com/news/2018/06/all-of-your-facebook-memories-are-now-in-one-place/)).
- **Streaks help until they break.** Seven studies in the Journal of Consumer Research found that a broken streak reduces later engagement ([University of Colorado](https://www.colorado.edu/business/faculty-research/2023/04/19/or-track-how-broken-streaks-affect-consumer-decisions)). Duolingo's own writer calls the link between streaks and retention partly "correlation and selection bias" ([Lenny's Newsletter](https://www.lennysnewsletter.com/p/how-duolingo-reignited-user-growth)).
- **Fewer notifications win over a year.** Meta cut notification volume, lost visits at first, and gained usage after a year ([Analytics at Meta](https://medium.com/@AnalyticsAtMeta/notifications-why-less-is-more-how-facebook-has-been-increasing-both-user-satisfaction-and-app-9463f7325e7d)).
- **People accept notifications from people, not from products.** 62% of US adults accept personal-message notifications several times a day, against 6% for promotions more than once a day; when there are too many, 39% turn them all off ([YouGov](https://yougov.com/en-us/articles/36287-how-consumers-feel-about-push-notifications-2021)).
- **Beli is not evidence for a streak-free app.** The closest analogue uses weekly streak reminders, city leaderboards and invite-gated features ([Taste](https://tastecooking.com/beli-invites-the-loneliest-generation-to-dine-out/)). How much of its return comes from the friends feed and how much from those is unknown.

## What fits Moodie

| Mechanic | Evidence | How it goes wrong | Fits the philosophy | In Moodie |
| --- | --- | --- | --- | --- |
| Reading friends, and hearing back | Strong (PNAS; Letterboxd and Beli behaviour) | Pressure to perform | Yes | Existing feed, replies and conversations. New: a mark, not a number, when something is new since you last looked. |
| A message from a person | Strong (YouGov; Meta) | Faked "from a person" messages got NGL sanctioned by the FTC | Yes | Push for three moments only, each from a real person or from yourself. |
| Daily shared prompt | Reach is real, decay is real | Staged answers, novelty wearing off | Partly | The daily question, answered with a film. No count of days. |
| Weekly ritual | One app, promising | Unknown | Yes, and it matches how often people watch films | Not built yet. See "Next". |
| Memories | Strong at scale | Needs an archive | Yes: it is "gentle memory" | A viewing from a month, six months or whole years ago. |
| Home-screen widget | Strongest disclosed daily use (Airbuds, Locket) | Empty without friends | Yes | Not built yet. See "Next". |
| Recaps | Huge once a year (Spotify Wrapped) | A spike, not a habit; stat counters read as scorekeeping | Partly | Not built. |
| Streaks, leaderboards, invite-gating | They work | Drop-off when broken; anxiety; competition | No | Never. |

## What was built from this

All of it is on the server and in both apps: the web and the iPhone show the same things in the same places.

1. **The daily question.** One question a day, the same for everyone, answered with one film: "An ending you still think about", "A film you saw too young". Sixty questions to start, in `server/src/services/dailyQuestions.ts`.
   - Before you answer you can see who has answered, not what they chose. Answering shows everyone's films, grouped so that people who chose the same film stand together.
   - Yesterday's answers are open to read without answering.
   - An answer is a film and nothing else. There are no words, so there is nothing new to moderate and nobody has to be clever.
   - Answering can put the film in your diary with one tap. That is the point underneath: every answer is a film two people may turn out to share, which is what discovery runs on ([DISCOVERY.md](DISCOVERY.md)).
   - There is no streak and no record of days missed.
2. **Today.** One read for the opening screen: the question, what is waiting for you (films to watch, reminders due, replies owed), how much is new since you last looked, a memory if there is one, and one film through people.
3. **New since you last looked.** The server now stores when a person last opened their activity, so a badge can be honest. Things addressed to you are counted apart from new responses by people you follow.
4. **Memories.** "A year ago today" from your own diary. Private viewings count, because only you see it.
5. **Notifications.** A list in the app and, for what is worth it, the phone: what people send you, reactions, what your circle did, a film through a person with the reason, and after days away what is actually waiting. How much is sent follows where the person is and whether they open what they get. See [NOTIFICATIONS.md](NOTIFICATIONS.md).
6. **Tonight.** Everything else in Moodie fills a list: films friends sent, films found through people, films saved. An evening needs one film, not a list, and choosing is where every catalogue app loses people. Tonight deals at most five films from those lists, one at a time, each with the person it came through and their words, and keeps the one that is chosen.
   - The hand turns over each day and is the same within a day. It is dealt in turn from each source, so it is never five of one kind while another kind waits. A reminder that has come due leads. Films already in the diary are left out.
   - Passing a film loses nothing: it is still on the list it came from.
   - One choice a day. The film chosen is shown at the top of Home. The next day Home asks how it landed, with one tap to write about it and one to say it was not watched. Nothing is asked after a week.
   - The person who recommended it is told only if the chooser says so ("Tell hiro it's tonight"). Otherwise nobody knows, the same as a save or a private viewing. Taking the choice back takes the word back.
   - It has its own place in the navigation on both apps, because it is the answer to the question people open a film app with.

The reminder for the daily question is a local notification the phone schedules for itself at a time the person picks. The server is not involved and it is off until they turn it on.

## Rules this sets

- A notification is about something real: a person, a film, or something you asked for. Never "You haven't logged in a while".
- Someone who is away is asked back at most four times, each time with something that is actually waiting, and then left alone ([NOTIFICATIONS.md](NOTIFICATIONS.md)).
- At most one thing a day that Moodie thought of itself, and it can be ignored for ever without the app saying anything about it.
- Nothing counts days. No streak, no "3 days in a row", no recovery mechanic.
- Ask for notification permission in context (after the first recommendation is sent or received), never at first launch. Apple advises the same ([Apple](https://developer.apple.com/documentation/usernotifications/asking-permission-to-use-notifications)), and guideline 4.5.4 forbids requiring push or using it for promotion without opt-in ([App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)).

## Next

In order of how well the evidence supports each:

1. **A home-screen widget.** The question of the day, or the latest film from someone you follow. This is the mechanic with the best disclosed numbers. It needs a second target in the Xcode project and an app group, which has to be built and checked in Xcode.
2. **A weekly ritual.** "What did you watch this week?" on Sunday, answered by tapping films, shown beside the people you follow. Matches the real cadence of film watching better than a daily prompt.
3. **A link that works without an account.** Built 2026-11-30 (see [RECOMMENDATION_LIFECYCLE.md](RECOMMENDATION_LIFECYCLE.md)). Why it mattered: Beli's founders say 80% of its users arrive by referral ([Food Network](https://www.foodnetwork.com/fn-dish/news/beli-app-trend)). A recommendation someone can read and answer before joining is the same idea, and is already the top item in [IDENTITY.md](IDENTITY.md).
4. **Import from Letterboxd.** It gives a newcomer an archive on day one, which is what memories and discovery both need. Letterboxd exports CSV ([Letterboxd](https://letterboxd.com/about/importing-data/)).
5. **A yearly recap.** Words and films, no counters.

Tonight opens three more, each small once it exists:

6. **Where to watch it.** The film chosen for tonight, with the services it is on in the person's country. TMDB carries this (from JustWatch, which must be credited). It is the one fact missing between choosing a film and pressing play, and the one thing here that makes Moodie the place a person decides rather than the place they decide to leave. It needs the TMDB key in production and a country setting.
7. **The same film on the same night.** When two people who follow each other both choose a film for tonight and both chose to say so, tell each of them. No watch party, no chat: the fact is the feature, and the conversation afterwards already has a place.
8. **"How long have you got?"** Built 2026-11-30: one control on Tonight (any length, under two hours, under ninety minutes) that leaves out films known to run longer. A film whose length is not known stays in.

Not built, and why: (6) cannot be checked without the production TMDB key; (7) wants real pairs of people to see whether it reads as warm or as watched.

## What is not known

- Whether the daily question holds up after the novelty. BeReal says it might not. Watch whether people still answer in week four, and be ready to make it weekly.
- Whether any of this matters without friends on the app. Every mechanic above is weaker alone.
- Real open rates for Letterboxd and Beli. Nobody publishes them.
- Moodie's own numbers. What is counted, and what to hold it against, is in [ANALYTICS.md](ANALYTICS.md).
