-- +goose Up
-- Owned by the instance module (instance_settings).
--
-- "Who can create spaces" no longer offers everyone. A server that chose
-- it moves to the narrowest choice that still lets more than server
-- admins create one: server admins and the admins and owners of any
-- space (docs/architecture/permissions.md → Instance settings).
--
-- Expand-only: an older binary reads a value it does not know as server
-- admins only, which is stricter, so the floor stays.
UPDATE instance_settings SET value = '"space_admins"'
WHERE key = 'space_creation' AND value = '"everyone"';

-- +goose Down
UPDATE instance_settings SET value = '"everyone"'
WHERE key = 'space_creation' AND value = '"space_admins"';
