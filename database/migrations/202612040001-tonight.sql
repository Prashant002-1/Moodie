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
