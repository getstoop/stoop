-- +goose Up
-- Owned by the chat module (reminders) and the auth module (credentials).
-- A bot posts in an announcement channel only when its credential
-- carries messages.post_announcements, and reports a message only with
-- messages.report (docs/architecture/permissions.md → Actions asked of
-- bots alone).
--
-- A reminder a bot sets records the token that set it, and whether it
-- posts is decided on that token when it is due
-- (docs/architecture/messaging.md → Reminders). Revoking the token
-- deletes the credential row and, by the cascade, every reminder it
-- set; nothing else points at a reminder. A person's reminder records
-- none, however it was set.
ALTER TABLE reminders ADD COLUMN credential_id uuid
    CONSTRAINT reminders_credential_fkey REFERENCES credentials (id) ON DELETE CASCADE;
CREATE INDEX reminders_by_credential ON reminders (credential_id) WHERE credential_id IS NOT NULL;

-- An event a bot makes records the bot token that made it, or last
-- changed it, and its start line is posted only while that token could
-- post it (docs/architecture/messaging.md → Events). Revoking the token
-- leaves the card, which people have answered, and clears the column,
-- so the line is not posted. An event a bot made before this has none,
-- so its start line will not be posted either; a person's is null and
-- unchanged.
ALTER TABLE scheduled_events ADD COLUMN credential_id uuid
    CONSTRAINT scheduled_events_credential_fkey REFERENCES credentials (id) ON DELETE SET NULL;
CREATE INDEX scheduled_events_by_credential ON scheduled_events (credential_id) WHERE credential_id IS NOT NULL;

-- A bot's waiting reminders were set by bot tokens 00092 revoked, so
-- they have no token to be decided on and go with them. That holds
-- because 00092 to 00095 ship in one release: no bot token exists
-- between them to set a reminder this would wrongly delete.
DELETE FROM reminders USING users
WHERE users.id = reminders.user_id AND users.kind = 'bot';

-- An incoming webhook into an announcement channel keeps posting: its
-- credential is given the new grant. One into an ordinary channel is
-- not, and needs it ticked if its channel becomes one.
UPDATE credentials SET grants = array_append(credentials.grants, 'messages.post_announcements')
FROM incoming_webhooks hook
JOIN channels channel ON channel.id = hook.channel_id
WHERE hook.credential_id = credentials.id
  AND channel.post_policy = 'admins'
  AND NOT ('messages.post_announcements' = ANY (credentials.grants));

-- Additive: an older binary names its columns, sets reminders and
-- events without a credential and reads the two grants as words it does
-- not know. The schema floor stays where 00093 put it.

-- +goose Down
UPDATE credentials
SET grants = array_remove(array_remove(grants, 'messages.post_announcements'), 'messages.report')
WHERE grants && ARRAY['messages.post_announcements', 'messages.report'];
DROP INDEX scheduled_events_by_credential;
ALTER TABLE scheduled_events DROP COLUMN credential_id;
DROP INDEX reminders_by_credential;
ALTER TABLE reminders DROP COLUMN credential_id;
