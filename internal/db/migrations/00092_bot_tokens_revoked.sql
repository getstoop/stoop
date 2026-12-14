-- +goose Up
-- Owned by the auth module. A bot token is now bound to exactly one
-- space, with one row in credential_bounds naming it
-- (docs/architecture/identity.md → Bots and their credentials). The
-- tokens minted before had no space and can't be carried over, so every
-- one is revoked and is minted again for a space. Their bots stay active,
-- and incoming webhook credentials are left alone. The bounds of a
-- revoked token cascade with it.
DELETE FROM credentials WHERE kind = 'bot_token';

-- A bot token's bound names the membership it was minted under: the bot
-- (member_id) and when it joined (member_since), a foreign key onto that
-- one space_members row. Removing the bot from the space, however it
-- happens, deletes the row and with it the bound, in the same
-- transaction, which leaves the token reaching nothing; and a mint
-- checked against a membership that has since ended, even one the bot
-- has been given again, fails its insert. A channel bound (a hook's)
-- leaves both empty, which the key does not check. The unique index on
-- chat's table is what the key needs to point at; joined_at is set once,
-- when a membership row is made.
CREATE UNIQUE INDEX space_members_generation_idx ON space_members (space_id, user_id, joined_at);
ALTER TABLE credential_bounds
    ADD COLUMN member_id uuid,
    ADD COLUMN member_since timestamptz,
    ADD CONSTRAINT credential_bounds_membership_fkey
        FOREIGN KEY (space_id, member_id, member_since)
        REFERENCES space_members (space_id, user_id, joined_at) ON DELETE CASCADE;

-- Not a contract: an older binary reads credential_bounds by naming its
-- columns, writes no space bound, and finds no bot tokens.

-- +goose Down
-- A revoked token's secret was never stored, so it can't come back.
ALTER TABLE credential_bounds
    DROP CONSTRAINT credential_bounds_membership_fkey,
    DROP COLUMN member_id,
    DROP COLUMN member_since;
DROP INDEX space_members_generation_idx;
