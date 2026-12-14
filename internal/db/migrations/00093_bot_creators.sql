-- +goose Up
-- Owned by the auth module. Every bot records the server admin who made
-- it, and runs only while that person is active
-- (docs/architecture/identity.md → A bot's creator).
--
-- RESTRICT: a users row is only ever hard-deleted to undo a failed
-- registration, which can have created no bot (account deletion keeps
-- the row), so nothing should remove a creator; SET NULL would break the
-- rule below and CASCADE would take a bot and the author of its messages.
ALTER TABLE users ADD COLUMN created_by uuid REFERENCES users (id) ON DELETE RESTRICT;
CREATE INDEX users_created_by_idx ON users (created_by) WHERE created_by IS NOT NULL;

-- Existing bots, deactivated ones included, go to the server's owner.
UPDATE users SET created_by = owner.id
FROM (SELECT id FROM users WHERE is_owner) owner
WHERE users.kind = 'bot';

-- A server with no owner (00039 found no active admin to give it to, or
-- none has been named since): its longest-standing active admin.
UPDATE users SET created_by = admin.id
FROM (SELECT id FROM users
      WHERE role = 'admin' AND kind = 'person' AND deactivated_at IS NULL
      ORDER BY created_at, id LIMIT 1) admin
WHERE users.kind = 'bot' AND users.created_by IS NULL;

-- A server with no active admin at all: nobody can answer for its bots,
-- so they are deactivated as DeactivateBot would (credentials revoked)
-- and recorded under its longest-standing admin of any state.
DELETE FROM credentials
USING users bot
WHERE credentials.holder_id = bot.id AND bot.kind = 'bot' AND bot.created_by IS NULL;

UPDATE users SET created_by = admin.id, deactivated_at = COALESCE(users.deactivated_at, now())
FROM (SELECT id FROM users
      WHERE role = 'admin' AND kind = 'person'
      ORDER BY created_at, id LIMIT 1) admin
WHERE users.kind = 'bot' AND users.created_by IS NULL;

-- Bots and no admin of any state: there is nobody to record, and the
-- upgrade stops here with nothing changed.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM users WHERE kind = 'bot' AND created_by IS NULL) THEN
        RAISE EXCEPTION 'this server has bots and no server admin to record as their creator: run "stoop admin promote <username>" with the previous version, then upgrade again';
    END IF;
END
$$;
-- +goose StatementEnd

ALTER TABLE users ADD CONSTRAINT users_bot_has_creator
    CHECK (kind <> 'bot' OR created_by IS NOT NULL);

-- running_accounts is the one definition of an account that may act: it
-- is not deactivated (deletion deactivates too) and, for a bot, neither
-- is its creator. A person has no creator, so the second test passes.
CREATE VIEW running_accounts AS
SELECT account.id
FROM users account
LEFT JOIN users creator ON creator.id = account.created_by
WHERE account.deactivated_at IS NULL
  AND creator.deactivated_at IS NULL;

-- Contract: an older binary's bot insert names no creator and fails the
-- rule above, so it must refuse to start. The floor goes to this
-- migration's own number, as 00063's and 00091's did.
UPDATE schema_floor SET min_migration = 93;

-- +goose Down
UPDATE schema_floor SET min_migration = 91;
DROP VIEW running_accounts;
ALTER TABLE users DROP CONSTRAINT users_bot_has_creator;
DROP INDEX users_created_by_idx;
ALTER TABLE users DROP COLUMN created_by;
