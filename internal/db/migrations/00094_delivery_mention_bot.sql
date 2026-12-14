-- +goose Up
-- Owned by the integrations module. A message.mentioned delivery records
-- the bot whose mention made it, so each attempt and a redelivery ask
-- whether that bot runs, whatever the hook has been changed to name
-- since (docs/architecture/integrations.md → Outgoing). Null for every
-- other delivery. Additive: nothing older reads it.
ALTER TABLE webhook_deliveries ADD COLUMN mention_user_id uuid REFERENCES users (id);

-- +goose Down
ALTER TABLE webhook_deliveries DROP COLUMN mention_user_id;
