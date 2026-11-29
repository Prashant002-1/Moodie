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
