-- Moodie Database Schema
-- A film diary whose emotional record drives personal and social discovery.

-- Movies table for caching TMDB movie data
CREATE TABLE IF NOT EXISTS movies (
    id INTEGER PRIMARY KEY, -- TMDB movie ID
    title VARCHAR(500) NOT NULL,
    overview TEXT,
    release_date DATE,
    poster_path VARCHAR(255),
    backdrop_path VARCHAR(255),
    vote_average DECIMAL(3,1) DEFAULT 0.0,
    vote_count INTEGER DEFAULT 0,
    popularity DECIMAL(8,3) DEFAULT 0.0,
    runtime INTEGER,
    tmdb_data JSONB, -- Store full TMDB response
    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Genres table for movie genres
CREATE TABLE IF NOT EXISTS genres (
    id INTEGER PRIMARY KEY, -- TMDB genre ID
    name VARCHAR(100) NOT NULL
);

-- Users table for storing user profiles and preferences
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255) UNIQUE NOT NULL,
    username VARCHAR(100) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS bio VARCHAR(240) DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_hash VARCHAR(255);
-- NULL means the person has not chosen yet. 'off' keeps every language-model
-- feature and external assistant connection away from the account.
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_mode VARCHAR(8) CHECK (ai_mode IN ('on', 'off'));
-- The person's choice about email. On by default; nothing is queued for them when off.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_notifications BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS sessions (
    token_hash CHAR(64) PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS auth_attempts (
    key CHAR(64) PRIMARY KEY,
    attempts INTEGER NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

-- Legacy emotion-session table retained only as a migration source.
CREATE TABLE IF NOT EXISTS emotions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    movie_id INTEGER REFERENCES movies(id) ON DELETE CASCADE,
    session_id UUID DEFAULT gen_random_uuid(),
    neutral DECIMAL(3,2) DEFAULT 0.00,
    happy DECIMAL(3,2) DEFAULT 0.00,
    sad DECIMAL(3,2) DEFAULT 0.00,
    angry DECIMAL(3,2) DEFAULT 0.00,
    fearful DECIMAL(3,2) DEFAULT 0.00,
    disgusted DECIMAL(3,2) DEFAULT 0.00,
    surprised DECIMAL(3,2) DEFAULT 0.00,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, movie_id, created_at) -- Composite key for unique emotion sessions per movie viewing
);

-- Movie-Genre junction table
CREATE TABLE IF NOT EXISTS movie_genres (
    movie_id INTEGER REFERENCES movies(id) ON DELETE CASCADE,
    genre_id INTEGER REFERENCES genres(id) ON DELETE CASCADE,
    PRIMARY KEY (movie_id, genre_id)
);

-- Recommendations table for storing user recommendations
CREATE TABLE IF NOT EXISTS recommendations (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    emotion_id INTEGER REFERENCES emotions(id) ON DELETE CASCADE,
    movie_id INTEGER REFERENCES movies(id) ON DELETE CASCADE,
    recommendation_score DECIMAL(5,4) DEFAULT 0.0000,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- User watchlist and watched movies
CREATE TABLE IF NOT EXISTS user_movies (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    movie_id INTEGER REFERENCES movies(id) ON DELETE CASCADE,
    status VARCHAR(20) DEFAULT 'watchlist', -- 'watchlist', 'watched'
    rating INTEGER CHECK (rating >= 1 AND rating <= 10),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, movie_id, status)
);

-- Legacy user-maintained emotion-to-genre mappings retained for migration compatibility.
CREATE TABLE IF NOT EXISTS user_emotion_mappings (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    emotion VARCHAR(20) NOT NULL,
    genre_id INTEGER REFERENCES genres(id) ON DELETE CASCADE,
    weight DECIMAL(5,4) DEFAULT 0.0000,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, emotion, genre_id)
);

-- Legacy current-state profile retained for migration compatibility.
CREATE TABLE IF NOT EXISTS user_emotion_profiles (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE UNIQUE,
    neutral DECIMAL(3,2) DEFAULT 0.00,
    happy DECIMAL(3,2) DEFAULT 0.00,
    sad DECIMAL(3,2) DEFAULT 0.00,
    angry DECIMAL(3,2) DEFAULT 0.00,
    fearful DECIMAL(3,2) DEFAULT 0.00,
    disgusted DECIMAL(3,2) DEFAULT 0.00,
    surprised DECIMAL(3,2) DEFAULT 0.00,
    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- The diary is the current source of truth. A viewing, the viewer's response,
-- and the context needed to learn from it live in one atomic record.
CREATE TABLE IF NOT EXISTS diary_entries (
    id BIGSERIAL PRIMARY KEY,
    seed_key VARCHAR(160) UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    watched_on DATE NOT NULL DEFAULT CURRENT_DATE,
    rating DECIMAL(2,1) CHECK (rating IS NULL OR (rating >= 0.5 AND rating <= 5.0)),
    note VARCHAR(2000) DEFAULT '',
    visibility VARCHAR(12) NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
    neutral DECIMAL(4,3) NOT NULL DEFAULT 0.000 CHECK (neutral BETWEEN 0 AND 1),
    happy DECIMAL(4,3) NOT NULL DEFAULT 0.000 CHECK (happy BETWEEN 0 AND 1),
    sad DECIMAL(4,3) NOT NULL DEFAULT 0.000 CHECK (sad BETWEEN 0 AND 1),
    angry DECIMAL(4,3) NOT NULL DEFAULT 0.000 CHECK (angry BETWEEN 0 AND 1),
    fearful DECIMAL(4,3) NOT NULL DEFAULT 0.000 CHECK (fearful BETWEEN 0 AND 1),
    disgusted DECIMAL(4,3) NOT NULL DEFAULT 0.000 CHECK (disgusted BETWEEN 0 AND 1),
    surprised DECIMAL(4,3) NOT NULL DEFAULT 0.000 CHECK (surprised BETWEEN 0 AND 1),
    capture_method VARCHAR(12) NOT NULL DEFAULT 'manual' CHECK (capture_method = 'manual'), -- retained for data compatibility; active input is direct
    confidence DECIMAL(4,3) NOT NULL DEFAULT 1.000 CHECK (confidence = 1), -- retained for data compatibility
    legacy_user_movie_id INTEGER UNIQUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Track emotional evidence separately from wording and attached-media edits.
-- Backfill conservatively: old schemas did not record when feelings last changed.
ALTER TABLE diary_entries ADD COLUMN IF NOT EXISTS signal_updated_at TIMESTAMP;
ALTER TABLE diary_entries ADD COLUMN IF NOT EXISTS published_at TIMESTAMP;
UPDATE diary_entries SET signal_updated_at = GREATEST(created_at, updated_at) WHERE signal_updated_at IS NULL;
UPDATE diary_entries SET published_at = GREATEST(created_at, updated_at) WHERE visibility = 'public' AND published_at IS NULL;

CREATE OR REPLACE FUNCTION moodie_track_signal_version() RETURNS trigger AS $signal_version$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.signal_updated_at := GREATEST(NEW.created_at, NEW.updated_at);
    NEW.published_at := CASE WHEN NEW.visibility = 'public' THEN NEW.signal_updated_at ELSE NULL END;
  ELSE
    IF ROW(NEW.neutral, NEW.happy, NEW.sad, NEW.angry, NEW.fearful, NEW.disgusted, NEW.surprised, NEW.watched_on, NEW.movie_id, NEW.user_id)
       IS DISTINCT FROM ROW(OLD.neutral, OLD.happy, OLD.sad, OLD.angry, OLD.fearful, OLD.disgusted, OLD.surprised, OLD.watched_on, OLD.movie_id, OLD.user_id) THEN
      NEW.signal_updated_at := CURRENT_TIMESTAMP;
    ELSE
      NEW.signal_updated_at := OLD.signal_updated_at;
    END IF;
    IF NEW.visibility = 'public' AND (OLD.visibility <> 'public' OR (trim(OLD.note) = '' AND trim(NEW.note) <> '')) THEN
      NEW.published_at := CURRENT_TIMESTAMP;
    ELSE
      NEW.published_at := OLD.published_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$signal_version$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS diary_signal_version ON diary_entries;
CREATE TRIGGER diary_signal_version BEFORE INSERT OR UPDATE ON diary_entries
  FOR EACH ROW EXECUTE FUNCTION moodie_track_signal_version();

-- Stable seed ownership is additive and nullable so ordinary user entries are
-- never mistaken for data that the explicit seed command may reconcile.
ALTER TABLE diary_entries ADD COLUMN IF NOT EXISTS seed_key VARCHAR(160);
CREATE UNIQUE INDEX IF NOT EXISTS idx_diary_entries_seed_key
    ON diary_entries(seed_key) WHERE seed_key IS NOT NULL;

-- A shared expression image is optional post media. It is deliberately
-- Optional post media stays separate from the person's saved feelings.
-- was inferred from that face.
CREATE TABLE IF NOT EXISTS entry_media (
    entry_id BIGINT NOT NULL REFERENCES diary_entries(id) ON DELETE CASCADE,
    kind VARCHAR(24) NOT NULL CHECK (kind IN ('expression_photo')),
    asset_path TEXT NOT NULL,
    alt_text VARCHAR(240) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (entry_id, kind)
);

ALTER TABLE entry_media ALTER COLUMN asset_path TYPE TEXT;

CREATE TABLE IF NOT EXISTS saved_films (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, movie_id)
);

CREATE TABLE IF NOT EXISTS follows (
    follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    followed_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (follower_id, followed_id),
    CHECK (follower_id <> followed_id)
);

CREATE TABLE IF NOT EXISTS entry_reactions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entry_id BIGINT NOT NULL REFERENCES diary_entries(id) ON DELETE CASCADE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, entry_id)
);

-- Comments belong to a saved response, not to the film in the abstract.
CREATE TABLE IF NOT EXISTS entry_comments (
    id BIGSERIAL PRIMARY KEY,
    seed_key VARCHAR(200),
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entry_id BIGINT NOT NULL REFERENCES diary_entries(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 1000),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE entry_comments ADD COLUMN IF NOT EXISTS seed_key VARCHAR(200);

-- Indexes for better performance
CREATE INDEX IF NOT EXISTS idx_emotions_user_id ON emotions(user_id);
CREATE INDEX IF NOT EXISTS idx_emotions_session_id ON emotions(session_id);
CREATE INDEX IF NOT EXISTS idx_emotions_created_at ON emotions(created_at);
CREATE INDEX IF NOT EXISTS idx_emotions_movie_id ON emotions(movie_id);
CREATE INDEX IF NOT EXISTS idx_movies_title ON movies(title);
CREATE INDEX IF NOT EXISTS idx_movies_release_date ON movies(release_date);
CREATE INDEX IF NOT EXISTS idx_movies_vote_average ON movies(vote_average);
CREATE INDEX IF NOT EXISTS idx_recommendations_user_id ON recommendations(user_id);
CREATE INDEX IF NOT EXISTS idx_recommendations_created_at ON recommendations(created_at);
CREATE INDEX IF NOT EXISTS idx_user_movies_user_id ON user_movies(user_id);
CREATE INDEX IF NOT EXISTS idx_user_movies_status ON user_movies(status);
CREATE INDEX IF NOT EXISTS idx_user_emotion_mappings_user_id ON user_emotion_mappings(user_id);
CREATE INDEX IF NOT EXISTS idx_user_emotion_mappings_emotion ON user_emotion_mappings(emotion);
CREATE INDEX IF NOT EXISTS idx_user_emotion_profiles_user_id ON user_emotion_profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_diary_entries_user_date ON diary_entries(user_id, watched_on DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_diary_entries_public ON diary_entries(visibility, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_diary_entries_movie ON diary_entries(movie_id);
CREATE INDEX IF NOT EXISTS idx_saved_films_user ON saved_films(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_follows_followed ON follows(followed_id);
CREATE INDEX IF NOT EXISTS idx_entry_comments_entry ON entry_comments(entry_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_entry_comments_user ON entry_comments(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_entry_comments_seed_key ON entry_comments(seed_key) WHERE seed_key IS NOT NULL;

-- Insert initial genre data (TMDB standard genres)
INSERT INTO genres (id, name) VALUES 
(28, 'Action'),
(12, 'Adventure'),
(16, 'Animation'),
(35, 'Comedy'),
(80, 'Crime'),
(99, 'Documentary'),
(18, 'Drama'),
(10751, 'Family'),
(14, 'Fantasy'),
(36, 'History'),
(27, 'Horror'),
(10402, 'Music'),
(9648, 'Mystery'),
(10749, 'Romance'),
(878, 'Science Fiction'),
(10770, 'TV Movie'),
(53, 'Thriller'),
(10752, 'War'),
(37, 'Western')
ON CONFLICT (id) DO NOTHING;

-- Preserve records from the previous list-and-emotion model when this schema is
-- applied to an existing database. The old tables remain readable as a migration
-- source, but no current API writes to them.
CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
DO $migration$
BEGIN
IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE id = 'legacy-diary-import') THEN
INSERT INTO saved_films (user_id, movie_id, created_at)
SELECT user_id, movie_id, created_at
FROM user_movies
WHERE status = 'watchlist'
ON CONFLICT (user_id, movie_id) DO NOTHING;

INSERT INTO diary_entries (
    user_id, movie_id, watched_on, rating, visibility,
    neutral, happy, sad, angry, fearful, disgusted, surprised,
    capture_method, confidence, legacy_user_movie_id, created_at, updated_at
)
SELECT
    um.user_id,
    um.movie_id,
    um.created_at::date,
    CASE WHEN um.rating IS NULL THEN NULL ELSE ROUND((um.rating::numeric / 2.0) * 2) / 2 END,
    'private',
    COALESCE(e.neutral, 0), COALESCE(e.happy, 0), COALESCE(e.sad, 0),
    COALESCE(e.angry, 0), COALESCE(e.fearful, 0), COALESCE(e.disgusted, 0), COALESCE(e.surprised, 0),
    'manual', 1, um.id, um.created_at, um.created_at
FROM user_movies um
LEFT JOIN LATERAL (
    SELECT * FROM emotions source_emotion
    WHERE source_emotion.user_id = um.user_id AND source_emotion.movie_id = um.movie_id
    ORDER BY ABS(EXTRACT(EPOCH FROM (source_emotion.created_at - um.created_at))) ASC
    LIMIT 1
) e ON TRUE
WHERE um.status = 'watched'
ON CONFLICT (legacy_user_movie_id) DO NOTHING;

INSERT INTO schema_migrations (id) VALUES ('legacy-diary-import');
END IF;
END $migration$;

-- Native community safety. These tables also protect authenticated web reads.
CREATE TABLE IF NOT EXISTS user_blocks (
    blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (blocker_id, blocked_id),
    CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS user_blocks_reverse ON user_blocks(blocked_id, blocker_id);
CREATE TABLE IF NOT EXISTS moderation_reports (
    id BIGSERIAL PRIMARY KEY,
    reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_kind TEXT NOT NULL CHECK (target_kind IN ('response', 'comment', 'person')),
    target_id BIGINT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'removed')),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resolved_at TIMESTAMP,
    UNIQUE (reporter_id, target_kind, target_id)
);
CREATE INDEX IF NOT EXISTS moderation_reports_queue ON moderation_reports(status, created_at);
CREATE TABLE IF NOT EXISTS moderation_actions (
    target_kind TEXT NOT NULL CHECK (target_kind IN ('response', 'comment', 'person')),
    target_id BIGINT NOT NULL,
    reason TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (target_kind, target_id)
);

-- Human recommendation lifecycle. Additive: existing clients keep their contracts.
ALTER TABLE diary_entries ADD COLUMN IF NOT EXISTS enjoyment TEXT
    CHECK (enjoyment IN ('loved', 'liked', 'mixed', 'not_for_me'));
ALTER TABLE diary_entries ADD COLUMN IF NOT EXISTS highlights TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE diary_entries ADD COLUMN IF NOT EXISTS client_request_id UUID;
ALTER TABLE diary_entries ADD COLUMN IF NOT EXISTS request_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS diary_request_identity ON diary_entries(user_id, client_request_id);

CREATE TABLE IF NOT EXISTS film_suggestions (
    id BIGSERIAL PRIMARY KEY,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    origin TEXT NOT NULL CHECK (origin IN ('sent', 'discovered')),
    reason VARCHAR(1000) NOT NULL DEFAULT '',
    source_entry_id BIGINT REFERENCES diary_entries(id) ON DELETE SET NULL,
    linked_entry_id BIGINT REFERENCES diary_entries(id) ON DELETE SET NULL,
    archived BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (sender_id <> recipient_id),
    UNIQUE(sender_id, recipient_id, movie_id, origin)
);
CREATE INDEX IF NOT EXISTS suggestions_recipient ON film_suggestions(recipient_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS suggestions_sender ON film_suggestions(sender_id, created_at DESC, id DESC);
-- Opening a conversation is explicit and survives retracting a particular reply.
ALTER TABLE film_suggestions ADD COLUMN IF NOT EXISTS shared_at TIMESTAMP;
-- The recipient's own reminder to watch a recommended film. Only they can see
-- it. It is cleared when they archive the recommendation or link a viewing.
ALTER TABLE film_suggestions ADD COLUMN IF NOT EXISTS remind_at TIMESTAMP;
CREATE INDEX IF NOT EXISTS suggestions_reminders ON film_suggestions(recipient_id, remind_at) WHERE remind_at IS NOT NULL;

-- A reply is an explicitly shared message, never an automatic copy of a diary.
-- Deleting its viewing also retracts the reply. Visibility edits do not publish
-- a diary; only the independently composed reply and opted-in feeling snapshot
-- are visible to the other participant.
CREATE TABLE IF NOT EXISTS suggestion_replies (
    suggestion_id BIGINT PRIMARY KEY REFERENCES film_suggestions(id) ON DELETE CASCADE,
    entry_id BIGINT NOT NULL REFERENCES diary_entries(id) ON DELETE CASCADE,
    enjoyment TEXT NOT NULL CHECK (enjoyment IN ('loved', 'liked', 'mixed', 'not_for_me')),
    highlights TEXT[] NOT NULL DEFAULT '{}',
    note VARCHAR(1000) NOT NULL DEFAULT '',
    feelings JSONB,
    contains_spoilers BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS suggestion_messages (
    id BIGSERIAL PRIMARY KEY,
    suggestion_id BIGINT NOT NULL REFERENCES film_suggestions(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_request_id UUID NOT NULL,
    body VARCHAR(1000) NOT NULL CHECK (char_length(trim(body)) > 0),
    contains_spoilers BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, client_request_id)
);
CREATE INDEX IF NOT EXISTS suggestion_messages_order ON suggestion_messages(suggestion_id, id);
UPDATE film_suggestions s SET shared_at = COALESCE(
    (SELECT r.created_at FROM suggestion_replies r WHERE r.suggestion_id=s.id),
    (SELECT MIN(m.created_at) FROM suggestion_messages m WHERE m.suggestion_id=s.id))
WHERE s.shared_at IS NULL AND (EXISTS(SELECT 1 FROM suggestion_replies r WHERE r.suggestion_id=s.id)
    OR EXISTS(SELECT 1 FROM suggestion_messages m WHERE m.suggestion_id=s.id));

-- Email waiting to go out. One row per person, kind and recommendation, so
-- nothing is queued twice. `payload` is what the email said when it was queued;
-- delivery reads the recommendation again and skips a row that no longer applies.
-- `error` holds why a row was skipped or failed. `claimed_at` is a short lease
-- so two delivery runs never hand the same row to a provider.
CREATE TABLE IF NOT EXISTS notification_outbox (
    id BIGSERIAL PRIMARY KEY,
    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('recommendation', 'reminder', 'reply')),
    suggestion_id BIGINT NOT NULL REFERENCES film_suggestions(id) ON DELETE CASCADE,
    payload JSONB NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
    error TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_at TIMESTAMP,
    sent_at TIMESTAMP,
    UNIQUE (recipient_id, kind, suggestion_id)
);
CREATE INDEX IF NOT EXISTS notification_outbox_pending ON notification_outbox(id) WHERE status = 'pending';

-- Films a person has said are not for them. Discovery never offers these again.
-- Private to the person; nobody else can read it.
CREATE TABLE IF NOT EXISTS discovery_hidden (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, movie_id)
);

-- One answer a day to that day's question: a film. No words, so there is nothing new to moderate.
CREATE TABLE IF NOT EXISTS daily_answers (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    question_id TEXT NOT NULL,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, day)
);
CREATE INDEX IF NOT EXISTS daily_answers_day ON daily_answers(day, created_at);

-- When the person last looked at their activity. What is newer than this is new to them.
ALTER TABLE users ADD COLUMN IF NOT EXISTS activity_seen_at TIMESTAMP;
-- Notifications on the person's phone, on by default once a device asks for them.
ALTER TABLE users ADD COLUMN IF NOT EXISTS push_notifications BOOLEAN NOT NULL DEFAULT TRUE;

-- A phone that asked to be notified. A token belongs to one account at a time.
CREATE TABLE IF NOT EXISTS push_devices (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL DEFAULT 'ios' CHECK (platform IN ('ios')),
    environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS push_devices_user ON push_devices(user_id);

-- The same outbox row can also go to the person's phone. Tracked apart from the email.
ALTER TABLE notification_outbox ADD COLUMN IF NOT EXISTS push_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (push_status IN ('pending', 'sent', 'skipped', 'failed'));
ALTER TABLE notification_outbox ADD COLUMN IF NOT EXISTS push_error TEXT;
ALTER TABLE notification_outbox ADD COLUMN IF NOT EXISTS push_claimed_at TIMESTAMP;
ALTER TABLE notification_outbox ADD COLUMN IF NOT EXISTS push_sent_at TIMESTAMP;

-- A person's notifications: one row for each thing worth telling them, and what became of it.
-- The list they read in the app, the count on the bell and what is sent to their phone all come from here.
-- A row keeps who and which film. It never keeps anyone's words: those are read again when it is shown or sent,
-- so a deleted reply or a block takes effect at once.
CREATE TABLE IF NOT EXISTS notifications (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('recommendation', 'reply', 'message', 'reminder', 'follow', 'like', 'comment',
        'circle_response', 'question_answers', 'path', 'memory', 'waiting', 'start')),
    -- What the person can switch on and off, and what the caps count: direct (addressed to you), reactions,
    -- circle (people you follow), for_you (films and memories), return (after time away).
    category TEXT NOT NULL CHECK (category IN ('direct', 'reactions', 'circle', 'for_you', 'return')),
    actor_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    entry_id BIGINT REFERENCES diary_entries(id) ON DELETE CASCADE,
    suggestion_id BIGINT REFERENCES film_suggestions(id) ON DELETE CASCADE,
    movie_id INTEGER REFERENCES movies(id) ON DELETE CASCADE,
    -- How many events this row stands for: three likes on one response are one notification.
    count INTEGER NOT NULL DEFAULT 1 CHECK (count >= 1),
    -- One row per person and key. A second like on the same response updates the first row.
    dedupe_key TEXT NOT NULL,
    -- Identifiers and structure only (other people, a day, the reason a film is offered). Never free text.
    data JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at TIMESTAMP,
    -- Delivery to the phone. held: waiting for quiet hours to end. skipped and failed say why in push_reason.
    push_state TEXT NOT NULL DEFAULT 'pending' CHECK (push_state IN ('pending', 'held', 'sent', 'skipped', 'failed')),
    push_reason TEXT,
    push_after TIMESTAMP,
    push_claimed_at TIMESTAMP,
    push_sent_at TIMESTAMP,
    -- Set when the person opened the app from this notification.
    opened_at TIMESTAMP,
    UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS notifications_inbox ON notifications(user_id, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS notifications_unread ON notifications(user_id) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS notifications_to_push ON notifications(id) WHERE push_state IN ('pending', 'held');
CREATE INDEX IF NOT EXISTS notifications_sent ON notifications(user_id, push_sent_at DESC) WHERE push_state = 'sent';

-- A category the person turned off on their phone. No row means on.
CREATE TABLE IF NOT EXISTS notification_preferences (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (category IN ('direct', 'reactions', 'circle', 'for_you', 'return')),
    push BOOLEAN NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, category)
);

-- Where the person is, so nothing arrives at night, and when they were last here, so Moodie knows when to stay quiet.
ALTER TABLE users ADD COLUMN IF NOT EXISTS timezone TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS quiet_start SMALLINT NOT NULL DEFAULT 22 CHECK (quiet_start BETWEEN 0 AND 23);
ALTER TABLE users ADD COLUMN IF NOT EXISTS quiet_end SMALLINT NOT NULL DEFAULT 8 CHECK (quiet_end BETWEEN 0 AND 23);
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMP;
-- The hour of their day they usually open Moodie, 0 to 23. Planned notifications aim for it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS usual_hour SMALLINT CHECK (usual_hour BETWEEN 0 AND 23);
-- How many times they arrived in each hour of their own day; usual_hour is worked out from it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS active_hours SMALLINT[] NOT NULL DEFAULT '{}';

-- Phone delivery moved from the email outbox to the notifications table.
ALTER TABLE notification_outbox DROP COLUMN IF EXISTS push_status;
ALTER TABLE notification_outbox DROP COLUMN IF EXISTS push_error;
ALTER TABLE notification_outbox DROP COLUMN IF EXISTS push_claimed_at;
ALTER TABLE notification_outbox DROP COLUMN IF EXISTS push_sent_at;

-- Measuring how Moodie is used, on the person's terms. See docs/ANALYTICS.md.
--
-- 'unset': the person has not been asked. The days they used Moodie are counted; nothing the app observes is recorded.
-- 'on':    they agreed. The app may also send the allow-listed events in usage_events.
-- 'off':   they objected. Nothing is counted or recorded for them, and what was held is deleted.
ALTER TABLE users ADD COLUMN IF NOT EXISTS usage_analytics TEXT NOT NULL DEFAULT 'unset' CHECK (usage_analytics IN ('unset', 'on', 'off'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS usage_analytics_at TIMESTAMP;

-- One row for each day (UTC) a person used Moodie on a platform. Enough for daily, weekly and monthly use
-- and for retention; it does not say what they did or how often.
CREATE TABLE IF NOT EXISTS active_days (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    platform TEXT NOT NULL CHECK (platform IN ('ios', 'web', 'other')),
    PRIMARY KEY (user_id, day, platform)
);
CREATE INDEX IF NOT EXISTS active_days_by_day ON active_days(day, user_id);

-- What the app observed, for people who agreed. Names and properties are fixed lists checked in
-- server/src/analytics/events.ts; a row never holds words a person wrote, a film or another person.
CREATE TABLE IF NOT EXISTS usage_events (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id UUID NOT NULL,
    name TEXT NOT NULL,
    properties JSONB NOT NULL DEFAULT '{}',
    platform TEXT NOT NULL CHECK (platform IN ('ios', 'web', 'other')),
    app_version TEXT,
    session_id TEXT,
    occurred_at TIMESTAMP NOT NULL,
    received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, client_id)
);
CREATE INDEX IF NOT EXISTS usage_events_by_name ON usage_events(name, occurred_at);
CREATE INDEX IF NOT EXISTS usage_events_by_time ON usage_events(occurred_at);

-- Totals for a day. No row is about a person, and these are kept after the rows they were counted from are gone.
CREATE TABLE IF NOT EXISTS metrics_daily (
    day DATE NOT NULL,
    metric TEXT NOT NULL,
    dimension TEXT NOT NULL DEFAULT '',
    value DOUBLE PRECISION NOT NULL,
    computed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (day, metric, dimension)
);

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

-- What one person needs to run Moodie: scheduled work that records itself, a place for people's feedback,
-- a record of what the operator did, and what a person agreed to when they joined. See docs/RUNBOOK.md.

-- Each run of a scheduled job. The newest row for a job is also what stops two servers running it at once.
CREATE TABLE IF NOT EXISTS job_runs (
    id BIGSERIAL PRIMARY KEY,
    job TEXT NOT NULL,
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMP,
    ok BOOLEAN,
    summary TEXT,
    error TEXT
);
CREATE INDEX IF NOT EXISTS job_runs_latest ON job_runs(job, started_at DESC);

-- What people tell the people who make Moodie. Deleted with the account.
CREATE TABLE IF NOT EXISTS feedback (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('problem', 'idea', 'other')),
    message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 4000),
    context JSONB NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    note TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS feedback_open ON feedback(created_at) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS feedback_by_person ON feedback(user_id);

-- Everything done through the operator console, so there is an answer to "who changed this, and why".
CREATE TABLE IF NOT EXISTS operator_log (
    id BIGSERIAL PRIMARY KEY,
    action TEXT NOT NULL,
    target_kind TEXT,
    target_id BIGINT,
    detail JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS operator_log_recent ON operator_log(created_at DESC);

-- What a person agreed to when they joined, and that they said they are old enough. Only the fact and the time:
-- no date of birth is asked for or kept.
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMP;
ALTER TABLE users ADD COLUMN IF NOT EXISTS age_confirmed_at TIMESTAMP;

-- A session can be named without its token, shown to its owner and ended from another device.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS id BIGSERIAL;
CREATE UNIQUE INDEX IF NOT EXISTS sessions_by_id ON sessions(id);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS client TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

-- People who report something are told what was decided.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('recommendation', 'reply', 'message', 'reminder', 'follow', 'like', 'comment',
    'circle_response', 'question_answers', 'path', 'memory', 'waiting', 'start', 'report_outcome'));

-- Something the people who run Moodie need everyone to know, such as a change to the terms.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('recommendation', 'reply', 'message', 'reminder', 'follow', 'like', 'comment',
    'circle_response', 'question_answers', 'path', 'memory', 'waiting', 'start', 'report_outcome', 'announcement'));

-- The one film a person chose to watch on an evening. One a day, theirs alone unless they tell the sender.
CREATE TABLE IF NOT EXISTS tonight_picks (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    -- The recommendation it came from, when it came from one.
    suggestion_id BIGINT REFERENCES film_suggestions(id) ON DELETE SET NULL,
    -- Whether the person chose to tell whoever recommended it.
    told BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS tonight_picks_suggestion ON tonight_picks(suggestion_id) WHERE suggestion_id IS NOT NULL;

-- "They are watching it tonight": sent only when the person who chose the film asks for it.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('recommendation', 'reply', 'message', 'reminder', 'follow', 'like', 'comment',
    'circle_response', 'question_answers', 'path', 'memory', 'waiting', 'start', 'report_outcome', 'announcement', 'tonight'));

-- A recommendation as a link: one film and the sender's reason, readable by whoever is given the link,
-- with or without an account. Joining through it puts the film in the new person's recommendations.
-- Only a hash of the link is kept, as with sessions: the address itself is shown to the sender once.
CREATE TABLE IF NOT EXISTS recommendation_links (
    id BIGSERIAL PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    reason VARCHAR(1000) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP NOT NULL,
    -- Set when the sender takes the link back. It then opens nothing.
    revoked_at TIMESTAMP,
    -- How many times it was read, and how many people kept the film through it. Never who read it.
    opened INTEGER NOT NULL DEFAULT 0,
    accepted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS recommendation_links_sender ON recommendation_links(sender_id, created_at DESC);
