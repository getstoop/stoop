-- Message attachments: which files a message carries. Owned by the chat
-- module; file metadata (name, type, size) comes from the files module
-- through a port. Only internal/chat may use these queries.

-- name: InsertMessageAttachment :exec
INSERT INTO message_attachments (message_id, file_id, position)
VALUES ($1, $2, $3);

-- name: ListAttachmentsForMessages :many
SELECT message_id, file_id, position FROM message_attachments
WHERE message_id = ANY($1::uuid[])
ORDER BY message_id, position;

-- name: ListAttachmentFileIDsForMessage :many
SELECT file_id FROM message_attachments WHERE message_id = $1 ORDER BY position;

-- ListThreadFileIDsForRoots lists the files of these messages and of every
-- reply under them, for the retention sweep.
-- name: ListThreadFileIDsForRoots :many
SELECT a.file_id FROM message_attachments a
JOIN messages m ON m.id = a.message_id
WHERE m.id = ANY(sqlc.arg(ids)::uuid[]) OR m.thread_root_id = ANY(sqlc.arg(ids)::uuid[]);

-- PinnedAttachmentFileIDs: files attached to pinned messages, which
-- attachment retention keeps. Pins are capped per channel, so the list
-- stays small.
-- name: PinnedAttachmentFileIDs :many
SELECT a.file_id FROM message_attachments a
JOIN channel_pins p ON p.message_id = a.message_id;

-- IsAttachmentReadable: the file is attached to a message in a channel
-- the user can read. Files' download
-- rule for attachments that have no space.
-- name: IsAttachmentReadable :one
SELECT EXISTS (
    SELECT 1
    FROM message_attachments a
    JOIN messages m ON m.id = a.message_id
    JOIN channel_readers cr ON cr.channel_id = m.channel_id AND cr.user_id = $2
    WHERE a.file_id = $1
) AS readable;

-- ReferencedFileIDs: which of these files chat still points at — an
-- attachment on a message, a link preview's image, a space's icon, a
-- custom emoji's image or its still. The files module's sweep asks
-- through its port; anything else is an orphan.
-- name: ReferencedFileIDs :many
SELECT a.file_id::uuid AS id FROM message_attachments a WHERE a.file_id = ANY(sqlc.arg(ids)::uuid[])
UNION
SELECT p.image_file_id::uuid FROM link_previews p WHERE p.image_file_id = ANY(sqlc.arg(ids)::uuid[])
UNION
SELECT s.icon_file_id::uuid FROM spaces s WHERE s.icon_file_id = ANY(sqlc.arg(ids)::uuid[])
UNION
SELECT e.file_id::uuid FROM custom_emoji e WHERE e.file_id = ANY(sqlc.arg(ids)::uuid[])
UNION
SELECT e.still_file_id::uuid FROM custom_emoji e WHERE e.still_file_id = ANY(sqlc.arg(ids)::uuid[]);
