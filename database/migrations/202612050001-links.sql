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
