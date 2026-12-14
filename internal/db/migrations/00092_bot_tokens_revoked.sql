-- +goose Up
-- Owned by the auth module. A bot token is now bound to exactly one
-- space, with one row in credential_bounds naming it
-- (docs/architecture/identity.md → Bots and their credentials). The
-- tokens minted before had no space and can't be carried over, so every
-- one is revoked and is minted again for a space. Their bots stay active,
-- and incoming webhook credentials are left alone. The bounds of a
-- revoked token cascade with it.
DELETE FROM credentials WHERE kind = 'bot_token';

-- A space bound names the membership it was made under: the member
-- (member_id) and when they joined (member_since), a foreign key onto that
-- one space_members row. Removing the bot from the space, however it
-- happens, deletes the row and with it the bound, in the same
-- transaction, which leaves the token reaching nothing; and a mint
-- checked against a membership that has since ended, even one the bot
-- has been given again, fails its insert. MATCH FULL makes the tie
-- unavoidable: the three columns are all set (a space bound, which the
-- key then checks) or all empty (a channel bound, a hook's), and a space
-- bound with no membership is refused, where the default MATCH SIMPLE
-- would skip the check for a row with any column empty. It says the rule
-- in the key itself, with no separate check to keep in step. The unique
-- index on chat's table is what the key needs to point at; joined_at is
-- set once, when a membership row is made, and is never updated.
CREATE UNIQUE INDEX space_members_generation_idx ON space_members (space_id, user_id, joined_at);
ALTER TABLE credential_bounds
    ADD COLUMN member_id uuid,
    ADD COLUMN member_since timestamptz,
    ADD CONSTRAINT credential_bounds_membership_fkey
        FOREIGN KEY (space_id, member_id, member_since)
        REFERENCES space_members (space_id, user_id, joined_at) MATCH FULL ON DELETE CASCADE;
-- The cascade looks bounds up by the membership they name; without this
-- every membership deleted (a leave, a kick, a ban, a space or account
-- going) would scan the whole table while the removal holds its locks.
-- Partial: only a space bound names a membership.
CREATE INDEX credential_bounds_membership_idx ON credential_bounds (space_id, member_id, member_since)
    WHERE member_id IS NOT NULL;

-- Not a contract: an older binary reads credential_bounds by naming its
-- columns, writes no space bound, and finds no bot tokens.

-- +goose Down
-- A revoked token's secret was never stored, so it can't come back.
DROP INDEX credential_bounds_membership_idx;
ALTER TABLE credential_bounds
    DROP CONSTRAINT credential_bounds_membership_fkey,
    DROP COLUMN member_id,
    DROP COLUMN member_since;
DROP INDEX space_members_generation_idx;
