-- +goose Up
-- Owned by the auth module. last_active_at is when the person last used
-- the app while signed in: stamped with a session's use, which is
-- recorded at most once a minute, and never by a personal token's or a
-- bot token's (docs/architecture/identity.md → Last active). Null until
-- the first; a bot's stays null.
ALTER TABLE users ADD COLUMN last_active_at timestamptz;

-- Each person starts from the session rows they still have: the latest
-- recorded use of any, or its creation when none is recorded. Someone
-- with no session row left stays null.
UPDATE users SET last_active_at = latest.used_at
FROM (
    SELECT holder_id, max(coalesce(last_used_at, created_at)) AS used_at
    FROM credentials
    WHERE kind = 'session'
    GROUP BY holder_id
) latest
WHERE latest.holder_id = users.id;

-- +goose Down
ALTER TABLE users DROP COLUMN last_active_at;
