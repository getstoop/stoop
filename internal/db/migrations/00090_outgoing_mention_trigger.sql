-- +goose Up
-- Owned by the integrations module. The bot whose direct mention fires an
-- outgoing hook's message.mentioned trigger
-- (docs/architecture/integrations.md → Outgoing). NULL on a hook that
-- does not subscribe to it.
ALTER TABLE outgoing_webhooks ADD COLUMN mention_user_id uuid REFERENCES users (id) ON DELETE SET NULL;

-- +goose Down
ALTER TABLE outgoing_webhooks DROP COLUMN mention_user_id;
