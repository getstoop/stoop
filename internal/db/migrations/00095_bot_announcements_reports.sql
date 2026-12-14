-- +goose Up
-- Owned by the chat module (reminders) and the auth module (credentials).
-- A bot posts in an announcement channel only when its credential
-- carries messages.post_announcements, and reports a message only with
-- messages.report (docs/architecture/permissions.md → Actions asked of
-- bots alone).
--
-- A reminder a bot sets records the token that set it, and is checked
-- against that token when it is due (docs/architecture/messaging.md →
-- Reminders). Revoking the token deletes the credential row and, by the
-- cascade, every reminder it set; a reminder has no rows of its own
-- that point at it. Null for a reminder a person set, however.
ALTER TABLE reminders ADD COLUMN credential_id uuid REFERENCES credentials (id) ON DELETE CASCADE;
CREATE INDEX reminders_by_credential ON reminders (credential_id) WHERE credential_id IS NOT NULL;

-- A bot's waiting reminders were set by bot tokens 00092 revoked, so
-- they have no token to be checked against and go as its reminders do.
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

-- Additive: an older binary names its columns, sets reminders without a
-- credential and reads the two grants as words it does not know. The
-- schema floor stays where 00093 put it.

-- +goose Down
UPDATE credentials
SET grants = array_remove(array_remove(grants, 'messages.post_announcements'), 'messages.report')
WHERE grants && ARRAY['messages.post_announcements', 'messages.report'];
DROP INDEX reminders_by_credential;
ALTER TABLE reminders DROP COLUMN credential_id;
