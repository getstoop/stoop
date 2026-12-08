-- Events. Owned by the chat module.
-- Only internal/chat may use these queries.
--
-- An event's card is a messages row (kind 10) and reaches a client like
-- any other (messages.sql); this is the row beside it, and the answers.
-- internal/chat/scheduled_events.go.

-- name: CreateScheduledEvent :exec
INSERT INTO scheduled_events (message_id, channel_id, details, starts_at, ends_at, voice_channel_id, address, link)
VALUES (sqlc.arg(message_id), sqlc.arg(channel_id), sqlc.arg(details), sqlc.arg(starts_at), sqlc.narg(ends_at),
    sqlc.narg(voice_channel_id), sqlc.arg(address), sqlc.arg(link));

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
