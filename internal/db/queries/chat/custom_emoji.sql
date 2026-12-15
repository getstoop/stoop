-- Custom emoji, the server's one list. Owned by the chat module.

-- LockCustomEmoji serialises adds for the transaction, so the count
-- under the cap holds when two arrive at once (chat/custom_emoji.go).
-- name: LockCustomEmoji :exec
SELECT pg_advisory_xact_lock(4207040);

-- name: CountCustomEmoji :one
SELECT count(*) FROM custom_emoji;

-- name: CustomEmojiNameTaken :one
SELECT EXISTS (SELECT 1 FROM custom_emoji WHERE name = $1);

-- name: CreateCustomEmoji :one
INSERT INTO custom_emoji (id, name, file_id, still_file_id, created_by)
VALUES ($1, $2, $3, sqlc.narg(still_file_id), $4)
RETURNING *;

-- name: ListCustomEmoji :many
SELECT * FROM custom_emoji ORDER BY name;

-- name: GetCustomEmoji :one
SELECT * FROM custom_emoji WHERE id = $1;

-- name: DeleteCustomEmoji :one
DELETE FROM custom_emoji WHERE id = $1 RETURNING *;

-- ListCustomEmojiNamesByIDs is which of a message's emoji tokens name an
-- emoji the server has, and its name (chat/mention_tokens.go).
-- name: ListCustomEmojiNamesByIDs :many
SELECT id, name FROM custom_emoji WHERE id = ANY(sqlc.arg(ids)::uuid[]);

