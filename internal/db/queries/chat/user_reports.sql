-- Person reports. Owned by the chat module.
-- Only internal/chat may use these queries.

-- OpenUserReport opens a case about a person. No row comes back when they
-- have an open case already (the partial unique index); the caller locks
-- that one with LockOpenUserReport.
-- name: OpenUserReport :one
INSERT INTO user_reports (id, subject_id, status)
VALUES ($1, $2, 1)
ON CONFLICT (subject_id) WHERE status = 1 DO NOTHING
RETURNING id;

-- LockOpenUserReport is a person's open case, locked until the end of
-- the transaction, so a filing that joins it cannot land after it
-- closes. No row when it closed in between (or there is none).
-- name: LockOpenUserReport :one
SELECT id FROM user_reports WHERE subject_id = $1 AND status = 1 FOR UPDATE;

-- AddUserReportFiling records one person's report on a case. Nothing is
-- written when they have reported this case already.
-- name: AddUserReportFiling :execrows
INSERT INTO user_report_filings (report_id, reporter_id, reason, note)
VALUES ($1, $2, $3, $4)
ON CONFLICT (report_id, reporter_id) DO NOTHING;

-- name: GetUserReport :one
SELECT * FROM user_reports WHERE id = $1;

-- LockUserReport is a case, locked until the end of the transaction:
-- closing one reads where it stands and writes the outcome under the
-- lock, so two admins acting at once take turns. NOWAIT: a close that
-- finds the case locked lets go of its connection and tries again,
-- rather than wait holding one while the holder asks the pool for
-- another (the deactivation).
-- name: LockUserReport :one
SELECT * FROM user_reports WHERE id = $1 FOR UPDATE NOWAIT;

-- CloseUserReport closes an open case with the given outcome, and
-- deletes every admin's activity item for it in the same statement, so
-- no path closes a case and leaves an item pointing at it. No row means
-- it was closed already.
-- name: CloseUserReport :one
WITH closed AS (
    UPDATE user_reports r SET status = sqlc.arg(status), closed_by = sqlc.arg(closed_by)::uuid, closed_at = now()
    WHERE r.id = sqlc.arg(id) AND r.status = 1
    RETURNING r.*
), told AS (
    DELETE FROM activity_items a WHERE a.user_report_id IN (SELECT closed.id FROM closed)
)
SELECT * FROM closed;

-- ListUserReports is a page of the server's cases for an admin, without
-- the cases about the viewer: open ones newest opened first, closed ones
-- newest closed first (closed_at, then id). before_id pages in the same
-- order, from the cursor case's own closed_at. An open case has no
-- closed_at, so one ORDER BY serves both lists. No index leads with
-- closed_at: closed cases are kept only 90 days.
--
-- Each case comes with the counts of what came before about the same
-- person since the given time: their cases that opened before this one
-- and closed since, by outcome, and the reports of their messages filed
-- since, by where each case stands now. No index leads message_reports
-- with author_id: the table is small (data.md), and it is read once for
-- the page.
-- name: ListUserReports :many
WITH page AS (
    SELECT r.* FROM user_reports r
    -- The cursor case's closing time; none for an open one (paging by id
    -- alone), and none for one swept since.
    LEFT JOIN LATERAL (
        SELECT c.closed_at FROM user_reports c WHERE c.id = sqlc.narg(before_id)::uuid
    ) pivot ON true
    WHERE r.status = ANY(sqlc.arg(statuses)::smallint[])
      AND r.subject_id <> sqlc.arg(viewer_id)::uuid
      AND (sqlc.narg(before_id)::uuid IS NULL
           OR (pivot.closed_at IS NULL AND r.id < sqlc.narg(before_id)::uuid)
           OR (r.closed_at, r.id) < (pivot.closed_at, sqlc.narg(before_id)::uuid))
    ORDER BY r.closed_at DESC NULLS LAST, r.id DESC
    LIMIT sqlc.arg(lim)
), messages AS (
    SELECT m.author_id,
        count(*) FILTER (WHERE m.status = 2) AS removed,
        count(*) FILTER (WHERE m.status = 3) AS dismissed,
        count(*) FILTER (WHERE m.status = 1) AS still_open
    FROM message_reports m
    WHERE m.author_id IN (SELECT page.subject_id FROM page)
      AND m.created_at >= sqlc.arg(since)::timestamptz
    GROUP BY m.author_id
)
SELECT p.id, p.subject_id, p.status, p.closed_by, p.closed_at, p.created_at,
    earlier.deactivated::int AS earlier_deactivated,
    earlier.dismissed::int AS earlier_dismissed,
    COALESCE(messages.removed, 0)::int AS messages_removed,
    COALESCE(messages.dismissed, 0)::int AS messages_dismissed,
    COALESCE(messages.still_open, 0)::int AS messages_open
FROM page p
CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE e.status = 2) AS deactivated,
        count(*) FILTER (WHERE e.status = 3) AS dismissed
    FROM user_reports e
    WHERE e.subject_id = p.subject_id AND e.id < p.id
      AND e.status <> 1 AND e.closed_at >= sqlc.arg(since)::timestamptz
) earlier
LEFT JOIN messages ON messages.author_id = p.subject_id
ORDER BY p.closed_at DESC NULLS LAST, p.id DESC;

-- name: ListUserReportFilings :many
SELECT * FROM user_report_filings
WHERE report_id = ANY(sqlc.arg(report_ids)::uuid[])
ORDER BY created_at, reporter_id;

-- DeleteUserReportFilingsBy removes every report of a person a deleted
-- account filed, and returns whom each was about. The cases stay.
-- name: DeleteUserReportFilingsBy :many
WITH gone AS (
    DELETE FROM user_report_filings WHERE reporter_id = $1 RETURNING report_id
)
SELECT r.subject_id FROM user_reports r JOIN gone ON gone.report_id = r.id;

-- DeleteUserReportsAbout removes every case about a deleted account, open
-- or closed, with their filings by cascade.
-- name: DeleteUserReportsAbout :execrows
DELETE FROM user_reports WHERE subject_id = $1;

-- DeleteClosedUserReportsBefore removes the cases closed before the
-- cutoff, with their filings by cascade. An open case has no closed_at
-- and is never removed.
-- name: DeleteClosedUserReportsBefore :execrows
DELETE FROM user_reports WHERE status <> 1 AND closed_at < $1;
