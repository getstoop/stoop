-- Events. Owned by the chat module.
-- Only internal/chat may use these queries.
--
-- An event's card is a messages row (kind 10) and reaches a client like
-- any other (messages.sql); this is the row beside it, and the answers.
-- internal/chat/scheduled_events.go.

-- credential_id is the bot token that made it, null for a person's.
-- name: CreateScheduledEvent :exec
INSERT INTO scheduled_events (message_id, channel_id, details, starts_at, ends_at, voice_channel_id, address, link, credential_id)
VALUES (sqlc.arg(message_id), sqlc.arg(channel_id), sqlc.arg(details), sqlc.arg(starts_at), sqlc.narg(ends_at),
    sqlc.narg(voice_channel_id), sqlc.arg(address), sqlc.arg(link), sqlc.narg(credential_id));

-- name: GetScheduledEvent :one
SELECT * FROM scheduled_events WHERE message_id = sqlc.arg(message_id)::uuid;

-- ListScheduledEventsForMessages feeds one pass per page, as
-- ListPollVotesForMessages does.
-- name: ListScheduledEventsForMessages :many
SELECT * FROM scheduled_events WHERE message_id = ANY(sqlc.arg(message_ids)::uuid[]);

-- CountUpcomingEventsInChannel is a channel's events that have not ended
-- at now and are not cancelled, for the cap. An event with no end lasts
-- an hour.
-- name: CountUpcomingEventsInChannel :one
SELECT count(*) FROM scheduled_events
WHERE channel_id = sqlc.arg(channel_id)::uuid AND cancelled_at IS NULL
  AND COALESCE(ends_at, starts_at + interval '1 hour') > sqlc.arg(now)::timestamptz;

-- ListUpcomingEvents is the cards of a space's events that have not ended
-- at now and are not cancelled, in the channels the caller may read,
-- earliest start first. A deleted card has no event row; the check on
-- the message is for a row that slipped past that.
-- name: ListUpcomingEvents :many
SELECT m.* FROM scheduled_events e
JOIN message_with_reply m ON m.id = e.message_id
JOIN channels c ON c.id = e.channel_id
WHERE c.space_id = sqlc.arg(space_id)::uuid
  AND m.deleted_at IS NULL
  AND e.cancelled_at IS NULL
  AND COALESCE(e.ends_at, e.starts_at + interval '1 hour') > sqlc.arg(now)::timestamptz
  AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = e.channel_id AND cr.user_id = sqlc.arg(user_id)::uuid)
ORDER BY e.starts_at, e.message_id
LIMIT sqlc.arg(lim);

-- ListDueEventStarts is what a start run works through, earliest start
-- first: the events whose start has come, with no start line posted or
-- skipped yet, not cancelled, whose card is live. It locks nothing: the
-- run takes the channel row before the event (internal/chat/seq.go) and
-- claims each with ClaimEventStart.
-- The author's kind says whether the line is a bot's, checked against
-- the token recorded (credential_id) before it is posted.
-- name: ListDueEventStarts :many
SELECT e.message_id, e.channel_id, e.credential_id, m.author_id, u.kind AS author_kind FROM scheduled_events e
JOIN messages m ON m.id = e.message_id
JOIN users u ON u.id = m.author_id
WHERE e.starts_at <= sqlc.arg(now)::timestamptz
  AND e.started_at IS NULL AND e.cancelled_at IS NULL
  AND m.deleted_at IS NULL
ORDER BY e.starts_at, e.message_id
LIMIT sqlc.arg(lim);

-- ClaimEventStart marks a due event's start as handled for whoever holds
-- its channel row. No row means another run, a cancel or a move to a
-- later start got there first.
-- name: ClaimEventStart :one
UPDATE scheduled_events SET started_at = sqlc.arg(now)::timestamptz
WHERE message_id = sqlc.arg(message_id)::uuid AND starts_at <= sqlc.arg(now)::timestamptz
  AND started_at IS NULL AND cancelled_at IS NULL
RETURNING *;

-- UpdateScheduledEvent writes an edit and counts it. started_at is left
-- alone: UpdateEvent refuses to move a start once it has come or
-- started_at is set, so a moved start has it null and the start job
-- reads the new time.
-- name: UpdateScheduledEvent :exec
UPDATE scheduled_events
SET details = sqlc.arg(details), starts_at = sqlc.arg(starts_at), ends_at = sqlc.narg(ends_at),
    voice_channel_id = sqlc.narg(voice_channel_id), address = sqlc.arg(address), link = sqlc.arg(link),
    credential_id = sqlc.narg(credential_id), revision = revision + 1
WHERE message_id = sqlc.arg(message_id)::uuid;

-- CancelScheduledEvent marks an event cancelled and counts it; no row
-- when it was cancelled already.
-- name: CancelScheduledEvent :execrows
UPDATE scheduled_events
SET cancelled_at = sqlc.arg(cancelled_at), cancelled_by = sqlc.arg(cancelled_by)::uuid, revision = revision + 1
WHERE message_id = sqlc.arg(message_id)::uuid AND cancelled_at IS NULL;

-- ListEventChannelsUsingRoom is the channels whose events name a voice
-- room: the rows a delete of that room locks with it.
-- name: ListEventChannelsUsingRoom :many
SELECT DISTINCT channel_id FROM scheduled_events
WHERE voice_channel_id = sqlc.arg(voice_channel_id)::uuid;

-- ClearEventRoom takes a voice room off the events that name it in the
-- given channels and returns their cards.
-- name: ClearEventRoom :many
UPDATE scheduled_events SET voice_channel_id = NULL
WHERE voice_channel_id = sqlc.arg(voice_channel_id)::uuid AND channel_id = ANY(sqlc.arg(channel_ids)::uuid[])
RETURNING message_id, channel_id;
