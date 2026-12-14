-- +goose Up
-- Owned by the auth module. A bot token is now bound to exactly one
-- space, with one row in credential_bounds naming it
-- (docs/architecture/identity.md → Bots and their credentials). The
-- tokens minted before had no space and can't be carried over, so every
-- one is revoked and is minted again for a space. Their bots stay active,
-- and incoming webhook credentials are left alone. The bounds of a
-- revoked token cascade with it.
--
-- Not a contract: an older binary reads the table as it always did and
-- finds no bot tokens.
DELETE FROM credentials WHERE kind = 'bot_token';

-- +goose Down
-- Nothing to put back: a token's secret was never stored, so a revoked
-- one can't come back.
