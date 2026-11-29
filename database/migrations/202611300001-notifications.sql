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
