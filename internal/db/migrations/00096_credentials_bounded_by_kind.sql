-- +goose Up
-- Owned by the auth module (credentials), the integrations module
-- (webhook_deliveries) and the chat module (reminders).
--
-- Whether a credential is bounded is now read from its kind: a bot token
-- and a hook always are, a personal token and a session never
-- (docs/architecture/identity.md → Bots and their credentials), so
-- credentials.bounded goes. A personal token minted bounded before
-- tokens lost their bounds would reach everything its holder does once
-- the flag is gone, so any such token is revoked first; its bounds
-- cascade with it. Dropping the column drops the check that tied it to
-- the session kind.
DELETE FROM credentials WHERE kind = 'personal_token' AND bounded;
ALTER TABLE credentials DROP COLUMN bounded;

-- A message.mentioned delivery queued before 00094 recorded no bot, and
-- each attempt and a redelivery fell back to the hook's. The fallback is
-- gone. Its log row is given the hook's bot here, so a redelivery by hand
-- is checked against that bot. The job already queued for it carries its
-- own arguments, which this leaves alone (they are the jobs module's): one
-- still retrying names no bot and is ended unsent, as for a bot that does
-- not run.
UPDATE webhook_deliveries delivery SET mention_user_id = hook.mention_user_id
FROM outgoing_webhooks hook
WHERE hook.id = delivery.webhook_id
  AND delivery.event_type = 'message.mentioned'
  AND delivery.mention_user_id IS NULL;

-- A bot's reminder always records the token that set it: the token's
-- deletion cascades to it, and 00095 deleted every bot reminder from
-- before tokens were recorded. One without a token could still have been
-- written by a build between 00093 and 00095, and delivery would take it
-- for a person's, checked by no token, so it goes.
DELETE FROM reminders USING users
WHERE users.id = reminders.user_id AND users.kind = 'bot' AND reminders.credential_id IS NULL;

-- Contract: every older binary's queries name credentials.bounded, so it
-- must refuse to start. The floor goes to this migration's own number,
-- as 00070's did for the column it dropped.
UPDATE schema_floor SET min_migration = 96;

-- +goose Down
-- The deliveries keep the bot they were given, and a revoked token or
-- a deleted reminder can't come back.
UPDATE schema_floor SET min_migration = 93;
ALTER TABLE credentials ADD COLUMN bounded boolean NOT NULL DEFAULT false;
UPDATE credentials SET bounded = true WHERE kind IN ('bot_token', 'incoming_hook');
ALTER TABLE credentials ADD CONSTRAINT credentials_session_unbounded CHECK (kind <> 'session' OR NOT bounded);
