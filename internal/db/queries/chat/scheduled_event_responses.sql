-- Answers to an event. Owned by the chat module.
-- Only internal/chat may use these queries.
--
-- internal/chat/scheduled_event_responses.go.

-- ListEventResponsesForMessages is each event's answers in the order
-- they were given, from the people who may read its channel now: an
-- answer stays in the table when its person leaves and is hidden here,
-- so it is back if they return.
-- name: ListEventResponsesForMessages :many
SELECT r.message_id, r.user_id, r.going, r.created_at
FROM scheduled_event_responses r
JOIN scheduled_events e ON e.message_id = r.message_id
WHERE r.message_id = ANY(sqlc.arg(message_ids)::uuid[])
  AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = e.channel_id AND cr.user_id = r.user_id)
ORDER BY r.message_id, r.created_at, r.user_id;

-- SetEventResponse stores a person's answer, or changes it; the same
-- answer again changes no row. The time is the clock's, not the
-- transaction's start: the caller holds the channel row, so answers are
-- ordered as they were let in.
-- name: SetEventResponse :execrows
INSERT INTO scheduled_event_responses AS r (message_id, user_id, going, created_at)
VALUES (sqlc.arg(message_id)::uuid, sqlc.arg(user_id)::uuid, sqlc.arg(going), clock_timestamp())
ON CONFLICT (message_id, user_id) DO UPDATE SET going = EXCLUDED.going, created_at = EXCLUDED.created_at
WHERE r.going <> EXCLUDED.going;

-- name: ClearEventResponse :execrows
DELETE FROM scheduled_event_responses
WHERE message_id = sqlc.arg(message_id)::uuid AND user_id = sqlc.arg(user_id)::uuid;

-- ListEventGoers is who is going to an event among the people who may
-- read its channel now, in the order they answered: the people its
-- start line names. With except_user_id it leaves that person out: a
-- change or a cancel tells everyone going but whoever made it.
-- name: ListEventGoers :many
SELECT r.user_id FROM scheduled_event_responses r
JOIN scheduled_events e ON e.message_id = r.message_id
WHERE r.message_id = sqlc.arg(message_id)::uuid AND r.going
  AND (sqlc.narg(except_user_id)::uuid IS NULL OR r.user_id <> sqlc.narg(except_user_id)::uuid)
  AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = e.channel_id AND cr.user_id = r.user_id)
ORDER BY r.created_at, r.user_id;
