-- +goose Up
-- Owned by the auth module (credentials).
--
-- A session the desktop app or the mobile app signed in for lasts 90
-- days from its last use instead of a fixed time from sign-in: each
-- recorded use moves its expiry on (docs/architecture/identity.md →
-- Sessions). The mark is set when the session is made and never
-- changes. Only a session can have it. Sessions that exist now keep
-- their fixed expiry; an app gets the new kind at its next sign-in.
--
-- Additive: an older binary never sets the mark and never moves an
-- expiry, so a marked session simply ends at the expiry it last had.
ALTER TABLE credentials
    ADD COLUMN extends_on_use boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT credentials_extends_only_sessions CHECK (kind = 'session' OR NOT extends_on_use);

-- +goose Down
ALTER TABLE credentials DROP COLUMN extends_on_use;
