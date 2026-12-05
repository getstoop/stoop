-- Content reports. Owned by the chat module.
-- Only internal/chat may use these queries.

-- OpenMessageReport opens a case for a message. No row comes back when
-- the message has an open case already (the partial unique index); the
-- caller reads that one with GetOpenMessageReportID.
-- name: OpenMessageReport :one
INSERT INTO message_reports (id, space_id, channel_id, message_id, author_id, message_sent_at, snapshot_text, snapshot_files, status)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1)
ON CONFLICT (message_id) WHERE status = 1 DO NOTHING
RETURNING id;

-- name: GetOpenMessageReportID :one
SELECT id FROM message_reports WHERE message_id = $1 AND status = 1;

-- AddMessageReportFiling records one person's report on a case. Nothing
-- is written when they have reported it already.
-- name: AddMessageReportFiling :execrows
INSERT INTO message_report_filings (report_id, reporter_id, reason, note)
VALUES ($1, $2, $3, $4)
ON CONFLICT (report_id, reporter_id) DO NOTHING;

-- name: GetMessageReport :one
SELECT * FROM message_reports WHERE id = $1;

-- CloseMessageReport closes an open case with the given outcome. No row
-- means it was closed already.
-- name: CloseMessageReport :one
UPDATE message_reports SET status = sqlc.arg(status), closed_by = sqlc.arg(closed_by)::uuid, closed_at = now()
WHERE id = sqlc.arg(id) AND status = 1
RETURNING *;

-- CloseReportsOfDeletedMessages closes the open cases about messages
-- being deleted, as removed (2) by whoever deleted them. Run by the
-- tombstone path, under the channel row.
-- name: CloseReportsOfDeletedMessages :exec
UPDATE message_reports SET status = 2, closed_by = sqlc.arg(closed_by)::uuid, closed_at = now()
WHERE message_id = ANY(sqlc.arg(message_ids)::uuid[]) AND status = 1;

-- ListMessageReports is a page of a space's cases for a moderator, newest
-- first, without the cases about the viewer's own messages. It reads the
-- channel's name whether or not the viewer is in the channel: a report
-- shows its one message to every moderator of the space. viewer_reads
-- says whether the viewer may open the channel (channel_readers), and
-- current_text is the message's text now, null once it is gone.
-- name: ListMessageReports :many
SELECT sqlc.embed(r), c.name AS channel_name,
    EXISTS (SELECT 1 FROM channel_readers cr
            WHERE cr.channel_id = r.channel_id AND cr.user_id = sqlc.arg(viewer_id)::uuid) AS viewer_reads,
    m.content AS current_text
FROM message_reports r
JOIN channels c ON c.id = r.channel_id
LEFT JOIN messages m ON m.id = r.message_id AND m.deleted_at IS NULL
WHERE r.space_id = sqlc.arg(space_id)
  AND r.status = ANY(sqlc.arg(statuses)::smallint[])
  AND r.author_id IS DISTINCT FROM sqlc.arg(viewer_id)::uuid
  AND (sqlc.narg(before_id)::uuid IS NULL OR r.id < sqlc.narg(before_id)::uuid)
ORDER BY r.id DESC
LIMIT sqlc.arg(lim);

-- name: ListMessageReportFilings :many
SELECT * FROM message_report_filings
WHERE report_id = ANY(sqlc.arg(report_ids)::uuid[])
ORDER BY created_at, reporter_id;

-- DeleteMessageReportFilingsBy removes every report a person filed, when
-- their account is deleted. The cases stay.
-- name: DeleteMessageReportFilingsBy :exec
DELETE FROM message_report_filings WHERE reporter_id = $1;
