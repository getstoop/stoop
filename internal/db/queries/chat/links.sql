-- Link previews. Owned by the chat module.

-- EnsureLinkPreview creates a pending row for a URL nobody has linked
-- before; an existing row is left alone.
-- name: EnsureLinkPreview :exec
INSERT INTO link_previews (url) VALUES ($1)
ON CONFLICT (url) DO NOTHING;

-- name: GetLinkPreview :one
SELECT * FROM link_previews WHERE url = $1;

-- name: SetLinkPreview :exec
UPDATE link_previews
SET state = $2, fetched_at = now(), title = $3, description = $4, site_name = $5,
    image_file_id = $6, image_width = $7, image_height = $8
WHERE url = $1;

-- name: InsertMessageLink :exec
INSERT INTO message_links (message_id, position, url, dismissed) VALUES ($1, $2, $3, $4);

-- name: ListDismissedMessageLinks :many
SELECT url FROM message_links WHERE message_id = $1 AND dismissed;

-- DismissMessageLink hides a link's card on one message; no rows means
-- the message doesn't link the URL.
-- name: DismissMessageLink :execrows
UPDATE message_links SET dismissed = true WHERE message_id = $1 AND url = $2;

-- name: DeleteMessageLinks :exec
DELETE FROM message_links WHERE message_id = $1;

-- name: DeleteMessageLinksExcept :exec
DELETE FROM message_links
WHERE message_id = sqlc.arg(message_id) AND NOT (url = ANY(sqlc.arg(urls)::text[]));

-- DismissUnrecordedMessageLink records a dismissal for a link that has
-- no row: one sent while previews were off, or past the cap. The
-- position follows the message's other rows; a dismissed row is never
-- shown, so its place among them doesn't matter.
-- name: DismissUnrecordedMessageLink :exec
INSERT INTO message_links (message_id, position, url, dismissed)
SELECT sqlc.arg(message_id), COALESCE(MAX(position) + 1, 0), sqlc.arg(url), true
FROM message_links WHERE message_id = sqlc.arg(message_id);

-- ListLinkPreviewsForMessages loads each message's fetched previews and,
-- fetched or not, its dismissed links.
-- name: ListLinkPreviewsForMessages :many
SELECT ml.message_id, ml.position, ml.dismissed, p.*
FROM message_links ml
JOIN link_previews p ON p.url = ml.url
WHERE ml.message_id = ANY($1::uuid[]) AND (ml.dismissed OR p.state = 'ok')
ORDER BY ml.message_id, ml.position;
