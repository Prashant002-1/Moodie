-- From the database review of 2026-11-29 (docs/DATABASE.md). Each index is here because a measured request
-- read a whole table without it, or because deleting a row had to search another table for what pointed at it.

-- Likes on a response. Every response shown in a feed, a diary, a film's page or a profile counts its likes;
-- without this each count read every like there is.
CREATE INDEX IF NOT EXISTS entry_reactions_by_entry ON entry_reactions(entry_id, created_at DESC);

-- Who wrote in public about a film: discovery, a film's page, the films a newcomer is asked about.
CREATE INDEX IF NOT EXISTS diary_public_by_film ON diary_entries(movie_id, user_id) WHERE visibility = 'public';

-- Signing in looks people up by lower-cased email or username. These also make "the same name in another case"
-- impossible at the database, which until now only the sign-up form prevented.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users(LOWER(email));
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower ON users(LOWER(username));

-- Columns that point at a response, a recommendation or a person. Deleting the thing pointed at
-- (a response, an account) otherwise reads each of these tables from end to end.
CREATE INDEX IF NOT EXISTS notifications_by_entry ON notifications(entry_id) WHERE entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_by_suggestion ON notifications(suggestion_id) WHERE suggestion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_by_actor ON notifications(actor_id) WHERE actor_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS suggestions_by_linked_entry ON film_suggestions(linked_entry_id) WHERE linked_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS suggestions_by_source_entry ON film_suggestions(source_entry_id) WHERE source_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS suggestion_replies_by_entry ON suggestion_replies(entry_id);
CREATE INDEX IF NOT EXISTS notification_outbox_by_suggestion ON notification_outbox(suggestion_id);
CREATE INDEX IF NOT EXISTS usage_events_by_person ON usage_events(user_id, occurred_at);

-- An index on a column with two possible values helps nothing and is written on every photo.
DROP INDEX IF EXISTS idx_entry_media_kind;

-- Every account has a joining time; code relies on it.
UPDATE users SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL;
ALTER TABLE users ALTER COLUMN created_at SET NOT NULL;
