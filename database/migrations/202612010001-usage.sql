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
