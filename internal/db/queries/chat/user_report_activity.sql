-- Person report activity items. Owned by the chat module.
-- Only internal/chat may use these queries.

-- RefreshUserReportActivityItems is a later filing on an open case, for
-- the admins who still hold its item unread: the item names the newest
-- reporter and time, under the id it has, so nothing that points at it
-- (a client's copy, a push waiting to be sent) goes stale. An item
-- already read is left as it is. Run under the case row, as every write
-- to a case is (chat.recordUserReportActivity).
-- name: RefreshUserReportActivityItems :exec
UPDATE activity_items SET actor_id = sqlc.arg(actor_id)::uuid, created_at = now()
WHERE user_report_id = sqlc.arg(user_report_id)::uuid
  AND user_id = ANY(sqlc.arg(user_ids)::uuid[])
  AND read_at IS NULL;

-- CreateUserReportActivityItems writes a case's item for each admin who
-- has none, and returns those: one item per case per admin
-- (activity_items_user_report_idx). It carries the reporter and nothing
-- else: no space, channel or message, and never the person reported.
-- name: CreateUserReportActivityItems :many
INSERT INTO activity_items (id, user_id, kind, user_report_id, actor_id)
SELECT r.id, r.user_id, 'user_report', sqlc.arg('user_report_id')::uuid, sqlc.arg('actor_id')::uuid
FROM (SELECT unnest(sqlc.arg('ids')::uuid[]) AS id, unnest(sqlc.arg('user_ids')::uuid[]) AS user_id) r
ON CONFLICT (user_report_id, user_id) WHERE user_report_id IS NOT NULL DO NOTHING
RETURNING *;
