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
