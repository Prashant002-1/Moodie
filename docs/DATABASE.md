# The database, reviewed

Written 2026-11-29. What was measured, what was changed, and what is still open. For what each table is for, read `database/schema.sql`; for how long things are kept, [ANALYTICS.md](ANALYTICS.md).

## How it was measured

`npm --workspace server run db:measure` fills a disposable PostgreSQL 16 database with a made-up community and times the requests the apps make most, through the real app. It refuses to run anywhere but a local database named `moodie_test_…`.

The community: 5,000 people, 150,000 responses, 157,000 likes, 100,000 follows, 30,000 recommendations, 120,000 notifications. One ordinary person with 30 responses, 40 follows and 60 followers makes every request 15 times; the median is reported.

**This says where time goes as the tables grow. It says nothing about a real deployment**: one machine, no network, no other people making requests at the same time. Before this, only the embedded database had been exercised, with a few dozen rows.

The whole test suite was also run against PostgreSQL for the first time since the notification and measuring migrations were written: 190 tests pass there, 187 on the embedded database (3 are PostgreSQL-only).

## What was found and changed

Median milliseconds, before and after:

| Request | Before | After | What was wrong |
| --- | --- | --- | --- |
| People list | 3,538 | 153 | Read and grouped every public response to return thirty people. Also returned everyone when no limit was given. |
| A person's page | 1,615 | 90 | Loaded every public response into the older engine to name one shared film. |
| Feelings search (older engine) | 2,375 | 158 | Reads and learns from every public response on every request. Now the most recent 8,000. |
| Home (`/today`) | 851 | 158 | Discovery read every public response. |
| Films through people | 849 | 151 | The same. |
| A film's page | 799 | 12 | Counted likes by reading every like, once for each response shown. |
| What your people made of a film | 783 | 99 | Discovery. |
| Who to send a film to | 777 | 92 | Discovery. |
| What connects you to a person | 697 | 99 | Discovery. |
| People to meet | 644 | 104 | Discovery. |
| Films for a newcomer | 207 | 109 | Counted every public response. Now counted once and kept ten minutes (this figure is with keeping switched off). |
| Feeds | 187–192 | 9–13 | The like count. |
| Diary | 135 | 6 | The like count. |
| Signing in | 106 | 102 | Deliberate: this is the cost of hashing the password. |

Everything else measured was already under 40 ms.

### One missing index did most of it

`entry_reactions` had its primary key on (person, response) and nothing by response. Every response on screen shows its like count, so every feed, diary, film page and profile read all 157,000 likes once per response. `entry_reactions_by_entry` fixes it.

### Discovery read everything, every time

`loadCommunity` loaded every public response, with its words and its film's description, for each of six endpoints, several of which Home calls at once. Now:

- **Only people near the viewer are read**: those they follow or are followed by, those they have exchanged a film with, the 200 friends of friends reached through the most people, and the 200 people with the most films in common. In a community smaller than that everyone is read and nothing changes; `reach` in `server/src/discovery/service.ts` holds the two numbers.
- **Only what the engine compares is read**: who, which film, the verdict, the feelings. Names, titles and words are fetched afterwards for the few things shown, which also re-checks that each may still be seen.
- Blocks are settled once per person, not once per response.

What is lost: in a large community, someone with one film in common and no other link is no longer a source. The lab ([DISCOVERY.md](DISCOVERY.md)) found that weighting barely-known people more or less made no consistent difference, so this is expected to cost little. It has not been measured on real people.

### The People list

It now chooses the page of people first and reads responses only for those thirty. Ordering comes from the same engine as the rest of discovery, in place of the older one. With no `limit` it returns 60 and a `nextOffset`; both apps already ask for 30.

### Indexes added (`202612020001-review.sql`)

| Index | For |
| --- | --- |
| `entry_reactions_by_entry` | Like counts |
| `diary_public_by_film` | Who wrote in public about a film |
| `users_email_lower`, `users_username_lower` (unique) | Signing in; and no two accounts whose names differ only in case |
| `notifications_by_entry`, `_by_suggestion`, `_by_actor`; `suggestions_by_linked_entry`, `_by_source_entry`; `suggestion_replies_by_entry`; `notification_outbox_by_suggestion`; `usage_events_by_person` | Deleting a response or an account has to find what points at it. Without these each delete read whole tables. |

Dropped: `idx_entry_media_kind`, an index on a column with one possible value.

A test now fails if a column pointing at a person, a response or a recommendation has no index.

## Safety

| | Before | Now |
| --- | --- | --- |
| Sign-in attempts | 40 per address per 15 minutes | The same, and 20 per account per 15 minutes from anywhere, counted whether or not the account exists |
| Other changes | No limit | 300 per session per 5 minutes; 60 follows and 40 recommendations per person per 10 minutes |
| The limiter itself | Two deletes on every sign-in request | One statement per count; expired rows go in the daily job. Keys are hashed. |
| Names differing only in case | Prevented by the sign-up form | Also impossible at the database |
| Time zone | Whatever the machine and the database defaulted to | The server process and every database session are set to UTC |
| API responses | No-store, no sniffing, no framing | Also a content policy that allows nothing, same-origin resource policy, and HSTS in production |

Since 2026-11-30, reading other people's responses, profiles and comments also needs sign-in. Before that the API answered anyone, so the limits above did nothing against someone collecting everything public without an account.

Follows are limited because each can notify someone: without a limit, following and unfollowing in a loop was a way to pester a person.

The numbers are judgement, not measurement. They are in `server/src/services/rateLimit.ts`.

Already sound, and left alone: passwords hashed with scrypt and a per-password salt; session tokens stored only as hashes; cookies HTTP-only, same-site, and secure in production; changes refused without the same-origin header; TLS to the database verified in full; a 10-second statement limit; every statement parameterised (the only text put into SQL is fixed names from source code).

## Not done

In the order they are likely to matter:

1. **Photos travel inside lists.** A photo is stored as text in `entry_media` and sent whole in every feed row that has one, up to about 2 MB each. It needs object storage and a change to both apps at once ([SERVICES_TO_CONNECT.md](SERVICES_TO_CONNECT.md)). This will be felt before anything in the table above.
2. **Discovery still does about 100 ms of work per request**, half in the database and half comparing people. The next step is to keep each person's ties and update them when a response changes, or to keep a viewer's result for a few seconds. Not done because either one trades away "a response made private disappears at once", which is tested today.
3. **The older engine** still serves the iPhone's Feelings search and still learns from 8,000 responses on each request. The lab found it no better than chance. Moving that tab to discovery through people would let it be removed.
4. **Times are stored without a zone** in 53 columns. Pinning everything to UTC removes the risk; converting the columns is a rewrite of every table and was left for a time when there is data worth the care.
5. **Five tables from before the diary** (`emotions`, `recommendations`, `user_movies`, `user_emotion_mappings`, `user_emotion_profiles`) are read by nothing except a one-time import. They are kept because, on an installation that has them, they are the only copy of that data. They are included in a person's download and deleted with their account.
6. **The People list sorts every account** on each request. Fine for tens of thousands.
7. **The notification planner** makes about eight small reads per person: 7 ms each, 9 seconds for 1,250 people if all were due at once. On a normal run only people in their usual hour are planned. Past a hundred thousand phones, choose who is due in the database.
8. **At deployment**: the API's database role should be able to read and write rows and nothing else (migrations run as a separate role); point-in-time backups; a restore that has been tried.
9. **Signing out other devices** one at a time. Changing the password signs out all of them.

## To run it again

```
createdb moodie_test_measure
MOODIE_TEST_DATABASE_URL=postgres://localhost/moodie_test_measure npm --workspace server run db:measure
MOODIE_TEST_DATABASE_URL=postgres://localhost/moodie_test_measure npm --workspace server test -- --runInBand
```

`--people=20000 --responses=40` changes the size. `--keep` leaves the data in place for looking at query plans.
