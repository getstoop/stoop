-- name: WriteSpaceChange :exec
INSERT INTO space_changes(space_id,app_id,actor_id,summary,note)
VALUES ($1,$2,$3,$4,$5);

-- name: TrimSpaceChanges :exec
DELETE FROM space_changes c
WHERE c.space_id = $1 AND c.id <= (
    SELECT sc.id FROM space_changes sc WHERE sc.space_id = $1 ORDER BY sc.id DESC OFFSET 200 LIMIT 1
);

-- name: ListSpaceChanges :many
SELECT c.id, c.app_id, c.summary, c.note, c.created_at,
       COALESCE(u.username::text, '')::text AS author
FROM space_changes c
LEFT JOIN users u ON c.actor_id = u.id AND u.deleted_at IS NULL
WHERE c.space_id = sqlc.arg(space_id) AND (sqlc.arg(app_id)::text = '' OR c.app_id = sqlc.arg(app_id))
ORDER BY c.id DESC LIMIT 200;

-- name: LockSpaceSettings :one
SELECT * FROM spaces WHERE id = $1 FOR NO KEY UPDATE;
