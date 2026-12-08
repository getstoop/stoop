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

-- CloseMessageReport closes an open case with the given outcome, and
-- deletes every moderator's activity item for it in the same statement,
-- so no path closes a case and leaves an item pointing at it. No row
-- means it was closed already.
-- name: CloseMessageReport :one
WITH closed AS (
    UPDATE message_reports r SET status = sqlc.arg(status), closed_by = sqlc.arg(closed_by)::uuid, closed_at = now()
    WHERE r.id = sqlc.arg(id) AND r.status = 1
    RETURNING r.*
), told AS (
    DELETE FROM activity_items a WHERE a.report_id IN (SELECT closed.id FROM closed)
)
SELECT * FROM closed;

-- CloseReportsOfDeletedMessages closes the open cases about messages
-- being deleted, as removed (2) by whoever deleted them, and returns the
-- author of each case's message, one row per case closed. It deletes
-- the moderators' activity items for those cases in the same statement,
-- as CloseMessageReport does. Run by the tombstone path, under the
-- channel row.
-- name: CloseReportsOfDeletedMessages :many
WITH closed AS (
    UPDATE message_reports r SET status = 2, closed_by = sqlc.arg(closed_by)::uuid, closed_at = now()
    WHERE r.message_id = ANY(sqlc.arg(message_ids)::uuid[]) AND r.status = 1
    RETURNING r.id, r.author_id
), told AS (
    DELETE FROM activity_items a WHERE a.report_id IN (SELECT closed.id FROM closed)
)
SELECT author_id FROM closed;

-- ListOpenReportAuthorsInChannel is the author of each open case's
-- message in a channel, one row per case, read before the channel's
-- delete takes the cases with it. No index leads with channel_id: the
-- table is small (data.md).
-- name: ListOpenReportAuthorsInChannel :many
SELECT author_id FROM message_reports WHERE channel_id = $1 AND status = 1;

-- ListMessageReports is a page of a space's cases for a moderator, newest
-- first, without the cases about the viewer's own messages. It reads the
-- channel's name whether or not the viewer is in the channel: a report
-- shows its one message to every moderator of the space. viewer_reads
-- says whether the viewer may open the channel (channel_readers), and
-- current_text is the message's text now, null once it is gone, and
-- current_details an event's details beside its title there, null on
-- anything but an event's card.
-- name: ListMessageReports :many
SELECT sqlc.embed(r), c.name AS channel_name,
    EXISTS (SELECT 1 FROM channel_readers cr
            WHERE cr.channel_id = r.channel_id AND cr.user_id = sqlc.arg(viewer_id)::uuid) AS viewer_reads,
    m.content AS current_text, e.details AS current_details
FROM message_reports r
JOIN channels c ON c.id = r.channel_id
LEFT JOIN messages m ON m.id = r.message_id AND m.deleted_at IS NULL
LEFT JOIN scheduled_events e ON e.message_id = m.id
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

-- CountOpenMessageReports is each space's open cases as one moderator
-- counts them: without the cases about their own messages, as
-- ListMessageReports leaves them out. A space with none has no row.
-- name: CountOpenMessageReports :many
SELECT space_id, count(*)::int AS open_count
FROM message_reports
WHERE space_id = ANY(sqlc.arg(space_ids)::uuid[])
  AND status = 1
  AND author_id IS DISTINCT FROM sqlc.arg(viewer_id)::uuid
GROUP BY space_id;

-- BlankSweptMessageReports empties the copy a case keeps of a message the
-- retention sweep has hard-deleted (message_id went null by its foreign
-- key), so the text and file names do not outlive the retention period.
-- Run by the sweep in the channel's transaction. No index leads with
-- channel_id: the table is small (data.md).
-- name: BlankSweptMessageReports :exec
UPDATE message_reports SET snapshot_text = '', snapshot_files = '{}'
WHERE channel_id = $1 AND message_id IS NULL
  AND (snapshot_text <> '' OR snapshot_files <> '{}');

-- DeleteClosedMessageReportsBefore removes the cases closed before the
-- cutoff, with their filings by cascade. An open case has no closed_at
-- and is never removed.
-- name: DeleteClosedMessageReportsBefore :execrows
DELETE FROM message_reports WHERE status <> 1 AND closed_at < $1;
