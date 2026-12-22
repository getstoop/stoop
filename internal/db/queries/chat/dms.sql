-- Direct messages: channels with no space, participants in dm_members.
-- Owned by the chat module. Only internal/chat may use these queries.

-- OpenDMChannel creates the channel for a dm_key or returns the existing
-- one: the no-op ON CONFLICT update makes RETURNING yield the row either
-- way, so two people opening the same conversation at once get the same
-- channel. The key is every participant sorted and joined, so this holds
-- for a pair and for a group alike.
-- name: OpenDMChannel :one
INSERT INTO channels (id, space_id, name, kind, dm_key)
VALUES ($1, NULL, '', 3, $2)
ON CONFLICT (dm_key) DO UPDATE SET dm_key = EXCLUDED.dm_key
RETURNING *;

-- DeleteNotesChannel deletes a person's own notes: the conversation whose
-- key is their id alone, with its messages by cascade. For an account
-- being deleted.
-- name: DeleteNotesChannel :exec
DELETE FROM channels WHERE kind = 3 AND dm_key = sqlc.arg(user_id)::text;

-- DMChannelExists is whether the user is in a conversation with this key
-- already: one that was started.
-- name: DMChannelExists :one
SELECT EXISTS (
    SELECT 1 FROM channels c
    JOIN dm_members d ON d.channel_id = c.id AND d.user_id = sqlc.arg(user_id)
    WHERE c.dm_key = sqlc.arg(dm_key)::text
) AS found;

-- name: AddDMMember :exec
INSERT INTO dm_members (channel_id, user_id) VALUES ($1, $2)
ON CONFLICT DO NOTHING;

-- name: IsDMMember :one
SELECT EXISTS (
    SELECT 1 FROM dm_members WHERE channel_id = $1 AND user_id = $2
) AS is_member;

-- name: ListDMMembers :many
SELECT user_id FROM dm_members WHERE channel_id = $1 ORDER BY user_id;

-- name: ListDMMembersForChannels :many
SELECT channel_id, user_id FROM dm_members
WHERE channel_id = ANY(sqlc.arg('channel_ids')::uuid[])
ORDER BY channel_id, user_id;

-- ListDMChannelsByUser is the caller's DM list, newest activity first,
-- with their read marker and their unread count. The count is not the
-- marker's: it is how many of their activity items in the conversation
-- are unread, about its timeline and its threads alike, since every
-- message there is addressed to them. The visibility rules are
-- Activity's (ListActivityCards): nothing in a conversation they muted
-- or a thread of it they muted, and only conversations they are in,
-- which the join to dm_members already says. A block deletes the items
-- it silences (DeleteActivityForBlocked) and a delete its message's, so
-- neither needs asking. The count reads the person's unread items
-- (activity_items_user_unread_idx), not any conversation's history.
-- docs/architecture/messaging.md → Alert counts.
-- name: ListDMChannelsByUser :many
WITH waiting AS (
    SELECT a.channel_id, count(*) AS unread_count
    FROM activity_items a
    JOIN messages m ON m.id = a.message_id
    WHERE a.user_id = sqlc.arg(user_id) AND a.read_at IS NULL
      AND a.space_id IS NULL AND a.channel_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)
    GROUP BY a.channel_id
)
SELECT sqlc.embed(c), r.last_read_message_id, d.closed_at,
    EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.channel_id = c.id AND cm.user_id = sqlc.arg(user_id)) AS muted,
    (CASE WHEN EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.channel_id = c.id AND cm.user_id = sqlc.arg(user_id)) THEN 0
          ELSE COALESCE(w.unread_count, 0) END)::bigint AS unread_count
FROM channels c
JOIN dm_members d ON d.channel_id = c.id AND d.user_id = sqlc.arg(user_id)
LEFT JOIN channel_reads r ON r.channel_id = c.id AND r.user_id = sqlc.arg(user_id)
LEFT JOIN waiting w ON w.channel_id = c.id
WHERE c.kind = 3
  -- A conversation holding somebody you blocked is not yours to see.
  AND NOT EXISTS (
    SELECT 1 FROM dm_members o
    JOIN user_blocks b ON b.blocked_id = o.user_id AND b.blocker_id = sqlc.arg(user_id)
    WHERE o.channel_id = c.id AND o.user_id <> sqlc.arg(user_id)
  )
ORDER BY c.last_message_id DESC NULLS LAST, c.created_at DESC;

-- ListDMLastMessages is the newest message of each conversation, by the
-- ids its channel row points at (last_message_id, which
-- RecomputeChannelLastMessage keeps on something that shows), for the
-- list's preview line, with its kind, which words a poll's. Only
-- messages in the user's own conversations:
-- an id from anywhere else finds nothing. A tombstone counts only while
-- it holds a thread, as in RecomputeChannelLastMessage, so a delete that
-- lands between reading the channels and this finds nothing rather than
-- a message the channel no longer points at.
-- name: ListDMLastMessages :many
SELECT m.id, m.channel_id, m.author_id, m.content, m.kind, m.created_at,
    (m.deleted_at IS NOT NULL)::bool AS deleted,
    COALESCE((SELECT f.file_id::text FROM message_attachments f WHERE f.message_id = m.id ORDER BY f.position LIMIT 1), '')::text AS first_file_id
FROM messages m
JOIN dm_members d ON d.channel_id = m.channel_id AND d.user_id = sqlc.arg(user_id)
WHERE m.id = ANY(sqlc.arg('message_ids')::uuid[])
  AND (m.deleted_at IS NULL OR EXISTS (SELECT 1 FROM threads t WHERE t.root_message_id = m.id));

-- SetDMClosed takes a conversation off the caller's own list, or puts it
-- back. Only their row: closing is never leaving.
-- name: SetDMClosed :exec
UPDATE dm_members
SET closed_at = CASE WHEN sqlc.arg(closed)::boolean THEN now() ELSE NULL END
WHERE channel_id = $1 AND user_id = $2;

-- ReopenDM puts a conversation back on every list it was closed off,
-- returning whose; a new message is what calls it.
-- name: ReopenDM :many
UPDATE dm_members SET closed_at = NULL
WHERE channel_id = $1 AND closed_at IS NOT NULL
RETURNING user_id;

-- SharesSpaceAmong: which of these users share at least one space with the
-- caller. The caller may message exactly those, so a short list back means
-- somebody in the request is out of reach.
-- name: SharesSpaceAmong :many
SELECT DISTINCT b.user_id FROM space_members a
JOIN space_members b ON b.space_id = a.space_id
WHERE a.user_id = sqlc.arg(user_id) AND b.user_id = ANY(sqlc.arg(ids)::uuid[]);

-- BlockedAmong: which of these users block, or are blocked by, the given
-- user. One round trip instead of a pair check each.
-- name: BlockedAmong :many
SELECT DISTINCT (CASE WHEN blocker_id = sqlc.arg(user_id) THEN blocked_id ELSE blocker_id END)::uuid AS user_id
FROM user_blocks
WHERE (blocker_id = sqlc.arg(user_id) AND blocked_id = ANY(sqlc.arg(ids)::uuid[]))
   OR (blocked_id = sqlc.arg(user_id) AND blocker_id = ANY(sqlc.arg(ids)::uuid[]));

-- ListDMCandidates: everyone the caller may start a conversation with —
-- the people they share a space with, minus blocks in either direction
-- and deactivated accounts. Bots are left out: see
-- docs/architecture/integrations.md.
-- name: ListDMCandidates :many
SELECT DISTINCT o.user_id FROM space_members me
JOIN space_members o ON o.space_id = me.space_id AND o.user_id <> me.user_id
JOIN users u ON u.id = o.user_id AND u.kind = 'person' AND u.deactivated_at IS NULL
WHERE me.user_id = sqlc.arg(user_id)
  AND NOT EXISTS (
    SELECT 1 FROM user_blocks b
    WHERE (b.blocker_id = sqlc.arg(user_id) AND b.blocked_id = o.user_id)
       OR (b.blocked_id = sqlc.arg(user_id) AND b.blocker_id = o.user_id)
  )
LIMIT sqlc.arg(lim);

-- ListDMPartnersOutsideSpaces is everyone in a conversation with the
-- user who shares no space with them: a change to the user reaches
-- those people by their own topic, as the rest hear it in a space.
-- name: ListDMPartnersOutsideSpaces :many
SELECT DISTINCT o.user_id FROM dm_members me
JOIN dm_members o ON o.channel_id = me.channel_id AND o.user_id <> me.user_id
WHERE me.user_id = sqlc.arg(user_id)
  AND NOT EXISTS (
    SELECT 1 FROM space_members a
    JOIN space_members b ON b.space_id = a.space_id
    WHERE a.user_id = sqlc.arg(user_id) AND b.user_id = o.user_id
  );
