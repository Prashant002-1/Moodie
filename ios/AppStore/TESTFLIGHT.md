# Getting to TestFlight

Written 2026-11-29. What stands between this repository and a build on a tester's phone, in order. Each line says who can do it. [RELEASE.md](RELEASE.md) has the longer notes on moderation and the App Store listing.

## Where the phone app stands

Updated 2026-11-30. Every push is now built and run on a Mac by GitHub Actions (`.github/workflows/ci.yml`, Xcode 26.6), which is how the lines below were checked. Nobody has yet used the app by hand since the new screens were written.

| Part | State | Checked how |
| --- | --- | --- |
| `MoodieCore` (models, API client, drafts, sentences) | Builds and passes 39 tests, including a live pass through the real server | `npm run test:native`, on macOS or Linux; CI job "iPhone core" |
| The app, with every screen written since 2026-11-29 | **Compiles.** The first Mac build stopped on one form the compiler could not type-check in reasonable time (the response composer); it was split into sections. Nothing else needed changing. | CI job "iPhone app builds" |
| The six journeys that existed (account, feelings search, the response journey, people and film continuity, recommendation and reply, sending a recommendation) | **Run on a simulator against a real server.** On the first run five of the six passed; the sixth failed on an expectation about Home that was written without seeing the screen. With that corrected, all six pass. | CI job "iPhone app runs its journey" |
| The new screens: the notification list and where it leads, notification settings, Your data, feedback, where you are signed in | **Run on a simulator, and pass**: the bell opens the list, an entry says who sent the film, settings show the switches, opening an entry goes to its conversation; Your data offers the download; feedback is sent and thanked; the session list shows this one. | The same job, `NewScreensTests` |
| Sign-up with the terms and age | **Partly run, and that part passes.** On a simulator the button is disabled for an empty form, the one sentence about age, terms and data is shown with no switches, and the terms open from the form. Completing sign-up is not exercised: the simulator's new-password field takes only one typed character from a test. **Sign up once by hand.** | `NewScreensTests` |
| The update and maintenance screen, the measuring question on Home, opening the app from a tapped notification | Compile. **Not run**: no test drives them, and a tapped notification needs Apple's service. | |
| How any of it looks | **Seen, in pictures.** A test walks the app on a simulator and photographs each screen; CI keeps them as the `iphone-screens` artifact of every run. The first set showed the app in light with the system's typefaces, nothing like the web. It now starts dark, in the web's two typefaces (Fraunces and Geist), with Tonight in its tabs, and the second set shows that. | `ios/MoodieUITests/ScreenGalleryTests.swift`; download the artifact from the run's page |
| Tonight, the set-aside list, Appearance in Account | Compile and run on a simulator as part of the picture walk (Tonight) or compile only (the other two). | |

So the first job on a Mac is no longer a build, and no longer a first look either. It is to use the app for ten minutes with a hand on it: pictures show how a screen is drawn, not how it moves or feels under a thumb.

## 1. Look at it once (you, on a Mac; about half an hour)

```sh
npm install
npm run preview:demo            # sample community on http://127.0.0.1:3101
xcodebuild -project ios/Moodie.xcodeproj -scheme Moodie -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro' \
  MOODIE_API_URL=http://127.0.0.1:3101/api build
```

Sign in as `ios_viewer` / `native-test-password`. Things to do that no test has done: **create an account** (the one journey CI cannot complete); then look at Home's today section and the measuring question, the bell and its list, Account, Notifications, and Account, Your data. If you would rather I looked, connect this Mac's copy of the repository to a session (Claude desktop app, Settings, Claude Code, Remote Control).

## 2. A public address for the API (you approve, then it is scripted)

TestFlight testers' phones need HTTPS. The AWS stack in `infra/` exists and has never had the app uploaded to it ([AWS_DEVELOPMENT_VERIFICATION.md](../../docs/AWS_DEVELOPMENT_VERIFICATION.md)).

- [ ] Approve the image upload and the TMDB key in the runtime secret.
- [ ] Apply the migrations, including `202611270001-discovery-hidden.sql`, `202611290001-daily-return.sql`, `202611300001-notifications.sql`, `202612010001-usage.sql` and `202612020001-review.sql`. All of them have been run against PostgreSQL 16 ([DATABASE.md](../../docs/DATABASE.md)).
- [ ] A public HTTPS address. The current stack has no inbound access by design.
- [x] Scheduled work (notifications every five minutes, upkeep once a day) is done by the server itself. Nothing to set up ([RUNBOOK.md](../../docs/RUNBOOK.md)).
- [ ] Set `OPERATOR_TOKEN` (32 characters or more) and `ALERT_WEBHOOK_URL`, so reports can be acted on within a day and you are told when one arrives.
- [ ] Apply `202612030001-operations.sql`, `202612030002-report-outcome.sql` and `202612030003-announcements.sql` with the other migrations.

## 3. Apple (you; needs the paid developer programme)

- [ ] Join the Apple Developer Program.
- [ ] Register the bundle identifier and turn on **Push Notifications** for it.
- [ ] Copy `ios/Config/Local.xcconfig.example` to `Local.xcconfig`; set the team, bundle identifier, API URL, privacy URL and support URL. The Release build refuses placeholders.
  - The privacy URL can be the web app's own page, `https://<your address>/about/privacy`, and the terms `https://<your address>/about/terms`: both are readable without signing in. **The words on both are a draft for you to review.**
  - The support URL needs an address you read. Feedback sent from inside the app arrives in `ops feedback`.
- [ ] Create an APNs key (Keys, Apple Push Notifications service). Put four settings on the server: `APNS_KEY` (the `.p8` contents), `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`. Without them nothing is pushed and every row says why; the app works the same.
- [ ] Create the app record in App Store Connect.

TestFlight builds use Apple's production push service. The app tells the server which one it is on.

## 4. What App Review asks of an app like this

Guideline numbers are from the [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/), read 2026-11-29.

| Requirement | State |
| --- | --- |
| 1.2 User-generated content: report, block, filtering, contact | Report and block are built, on responses, comments and people. Removal is by a person, with no automatic filter. A public contact address is still needed. The daily question adds no new text: an answer is a film. |
| 5.1.1(v) Account deletion in the app | Built: Account, Delete account. Deletes the diary, photos, follows, answers and devices. |
| 5.1.1(i) Privacy policy, in the app and on the listing | In-app text exists. **A public URL is still needed.** |
| 4.5.4 Push must not be required or used for promotion | Push is off until the person turns it on in Account, Notifications, and nothing depends on it. Each of five kinds has its own switch. Nothing promotional is sent; asking someone back is done at most four times, with something that is actually waiting for them ([NOTIFICATIONS.md](../../docs/NOTIFICATIONS.md)). |
| 5.1.1 Data collection | Measuring is described in [ANALYTICS.md](../../docs/ANALYTICS.md): counted days unless the person says no, events only if they say yes, a download of everything held, and deletion. No tracking, no third-party code. **The App Store privacy label must now include Product Interaction and Other Usage Data (linked, Analytics)**; the privacy manifest already declares them. |
| 5.1.2(i) No feature locked behind push | Nothing depends on it. |
| Privacy manifest | Updated: stored preferences (reason CA92.1) and the device token are declared. No tracking, no third-party SDKs. |
| 4.8 Sign in with Apple | Not required: Moodie has only its own accounts. |
| 2.1 A working account for review | Create one on the real service; never put it in this repository. |
| 2.3.6 Age rating | Answer Apple's questionnaire for user-written text and photos. Letterboxd, the nearest comparison, declares user-generated content and is rated 16+. |
| Export compliance | `ITSAppUsesNonExemptEncryption` is false: the app uses only the system's HTTPS. |

The first external TestFlight build goes through a short review of its own. Internal testers (up to 100, people on your team) do not wait for it.

## 5. Before inviting anyone

- [ ] A person who answers reports within a day, and a public way to reach them.
- [ ] A written answer from TMDB on use in a distributed app ([ROADMAP.md](../../docs/ROADMAP.md), Risks).
- [ ] Photos moved out of the database into object storage.
- [ ] Decide the feeling words. The app records up to three in order now; the seven words are still the placeholder set ([FEELINGS.md](../../docs/FEELINGS.md)).

## Not built for the phone yet

- A home-screen widget. It is the mechanic with the best evidence for daily use ([ENGAGEMENT.md](../../docs/ENGAGEMENT.md)) and needs a second target in the project, which has to be built in Xcode.
- Opening the right recommendation when a notification is tapped. It opens the app; Home shows what is waiting.
- The new look. The phone still uses the earlier design: system type, the older surfaces. Colours follow the shared tokens.
