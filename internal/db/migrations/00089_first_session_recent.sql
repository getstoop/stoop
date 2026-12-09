-- +goose Up
-- Owned by the auth module. The session the server's first account first
-- signs in with counts as a recent sign-in for longer than any other, so
-- first-run setup isn't interrupted to confirm it's you
-- (docs/architecture/identity.md → Confirm it's you).
--
-- recent_until is that longer window's end, on that one session only; NULL
-- on every other credential. It goes when the session does.
ALTER TABLE credentials ADD COLUMN recent_until timestamptz;

-- first_session_pending marks the first account until it gets its first
-- session, which takes the mark with it (CreateSession): registering and
-- signing in are two calls, so this is what makes that session the only
-- one. False for every account that already exists.
ALTER TABLE users ADD COLUMN first_session_pending boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE users DROP COLUMN first_session_pending;
ALTER TABLE credentials DROP COLUMN recent_until;
