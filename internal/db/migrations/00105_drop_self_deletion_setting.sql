-- +goose Up
-- Owned by the instance module (instance_settings).
--
-- The self-deletion switch is gone: everyone may delete their own account
-- (docs/architecture/identity.md → Deleting your account). The stored
-- choice goes with it.
--
-- Additive: an older binary that finds no row reads the default, on,
-- which is what every server now has.
DELETE FROM instance_settings WHERE key = 'self_deletion';

-- +goose Down
-- The choice is lost; the switch reads as on, its default.
