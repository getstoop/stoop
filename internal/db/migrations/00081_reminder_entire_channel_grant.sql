-- +goose Up
-- Owned by the chat module. Whether the credential that set a reminder
-- covered messages.notify_entire_channel in its channel (STOOP-597).
-- Delivery runs under the person's identity with no credential, so the
-- grant is recorded when the reminder is set and read when it is
-- delivered: without it @channel and @here in the text are plain words,
-- as they are in a message sent with that credential
-- (internal/chat/reminders.go). docs/architecture/messaging.md → Reminders.
--
-- Additive. A reminder already waiting was set as plain text and gets
-- false, and so does one an older binary inserts without the column:
-- either way its @channel stays words.
ALTER TABLE reminders ADD COLUMN may_notify_entire_channel boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE reminders DROP COLUMN may_notify_entire_channel;
