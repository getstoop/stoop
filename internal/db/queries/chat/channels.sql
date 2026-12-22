-- Channels within a space. Owned by the chat module.
-- Only internal/chat may use these queries.

-- name: CreateChannel :one
INSERT INTO channels (id, space_id, name, kind, position, private, post_policy)
VALUES (sqlc.arg(id), sqlc.arg(space_id)::uuid, sqlc.arg(name), sqlc.arg(kind), sqlc.arg(position), sqlc.arg(private), sqlc.arg(post_policy))
RETURNING *;

-- name: GetChannel :one
SELECT * FROM channels WHERE id = $1;

-- ListChannelsBySpace is the space's public channels and the private
-- ones the caller is in, with the caller's read marker, how many shown
-- messages are newer than it (all of them if they've never opened it; a
-- tombstone counts only as the placeholder of a thread with live
-- replies, and a quiet row never counts), and whether they muted it.
-- name: ListChannelsBySpace :many
SELECT sqlc.embed(c), r.last_read_message_id,
    EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.channel_id = c.id AND cm.user_id = sqlc.arg(user_id)) AS muted,
    (SELECT count(*) FROM messages m
     WHERE m.channel_id = c.id AND m.in_channel AND NOT m.quiet
       AND (m.deleted_at IS NULL OR EXISTS (SELECT 1 FROM threads t WHERE t.root_message_id = m.id))
       AND (r.last_read_message_id IS NULL OR m.id > r.last_read_message_id)) AS unread_count
FROM channels c
LEFT JOIN channel_reads r ON r.channel_id = c.id AND r.user_id = sqlc.arg(user_id)
WHERE c.space_id = sqlc.arg(space_id)::uuid
  AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = c.id AND cr.user_id = sqlc.arg(user_id))
ORDER BY c.position, c.created_at;

-- name: SetChannelLastMessage :exec
UPDATE channels SET last_message_id = $2 WHERE id = $1;

-- NextChannelSeq takes the next position in the channel log, and with it
-- the channel row until the transaction ends: message writes in one
-- channel commit one at a time, so "next" is exact. A transaction that
-- writes message rows takes this (or LockChannel) before anything else
-- (internal/chat/seq.go).
-- name: NextChannelSeq :one
UPDATE channels SET seq = seq + 1 WHERE id = $1 RETURNING seq;

-- UpsertChannelRead moves a user's marker forward; it never goes backwards
-- (UUIDv7 IDs are time-ordered, so GREATEST is "newest"). It returns
-- where the marker ends up, and where it was before (the nil id with none):
-- the sub-select sees the statement's starting snapshot, so it reads the
-- row as it stood before this write.
-- name: UpsertChannelRead :one
INSERT INTO channel_reads AS cr (user_id, channel_id, last_read_message_id)
VALUES ($1, $2, $3)
ON CONFLICT (user_id, channel_id) DO UPDATE
SET last_read_message_id = GREATEST(cr.last_read_message_id, EXCLUDED.last_read_message_id),
    updated_at = now()
RETURNING cr.last_read_message_id,
    COALESCE((SELECT before.last_read_message_id FROM channel_reads before
              WHERE before.user_id = cr.user_id AND before.channel_id = cr.channel_id),
             '00000000-0000-0000-0000-000000000000')::uuid AS previous_message_id;

-- name: UpdateChannel :one
UPDATE channels
SET name = COALESCE(sqlc.narg('name'), name),
    topic = COALESCE(sqlc.narg('topic'), topic),
    post_policy = COALESCE(sqlc.narg('post_policy'), post_policy)
WHERE id = $1
RETURNING *;

-- LockChannel holds a channel's row until the transaction ends, which
-- makes anything that adds a row pointing at it wait.
-- name: LockChannel :one
SELECT id FROM channels WHERE id = $1 FOR UPDATE;

-- LockChannelNoKey is LockChannel for a transaction that writes the
-- channel's messages and membership, or a person's markers and activity
-- in several conversations at once (Mark all read), but must not hold up
-- a row that only points at the channel. It excludes every other writer of the channel
-- (NextChannelSeq, LockChannel, ShareChannel, a reorder, a delete) as
-- LockChannel does, but lets a foreign-key check through: a row that
-- only points at the channel (a mute, a reminder) does not wait on it,
-- and so can't be caught in a cycle with it.
-- name: LockChannelNoKey :one
SELECT id FROM channels WHERE id = $1 FOR NO KEY UPDATE;

-- LockWelcomeChannel is the channel a space welcomes someone joining
-- through an invite in, held as LockChannelNoKey holds one: the landing
-- channel (default_channel_id) while it is a public text channel, else
-- the first public text channel in the order the clients list them
-- (position, then age). No row when the space has welcoming off or no
-- such channel. Only the channel row is locked, not the space's.
-- name: LockWelcomeChannel :one
SELECT c.* FROM channels c
JOIN spaces s ON s.id = c.space_id
WHERE s.id = sqlc.arg(space_id)::uuid
  AND s.welcome_new_members
  AND c.kind = 1 AND NOT c.private
ORDER BY c.id IS NOT DISTINCT FROM s.default_channel_id DESC, c.position, c.created_at
LIMIT 1
FOR NO KEY UPDATE OF c;

-- LockChannelKeyShare holds a channel's row against a delete alone, as a
-- foreign-key check on a row pointing at it does: an event takes its
-- voice room this way, in id order with its own channel (seq.go).
-- name: LockChannelKeyShare :one
SELECT id FROM channels WHERE id = $1 FOR KEY SHARE;

-- ShareChannel is LockChannel for a transaction that only reads the
-- channel's messages but writes rows a writer there also takes (a read
-- marker and its activity): it waits for the writers and they for it,
-- Mark all read's LockChannelNoKey included, while readers don't wait
-- for one another.
-- name: ShareChannel :one
SELECT id FROM channels WHERE id = $1 FOR SHARE;

-- name: DeleteChannel :exec
DELETE FROM channels WHERE id = $1;

-- CountPublicChannelsInSpace is how many channels every member sees:
-- private ones are left out, and voice channels (kind 2) when they are
-- hidden.
-- name: CountPublicChannelsInSpace :one
SELECT count(*) FROM channels
WHERE space_id = sqlc.arg(space_id)::uuid AND NOT private
  AND (sqlc.arg(with_voice)::bool OR kind <> 2);

-- name: SetChannelPosition :exec
UPDATE channels SET position = sqlc.arg(position) WHERE id = sqlc.arg(id) AND space_id = sqlc.arg(space_id)::uuid;

-- ListChannelIDsByKind lists a space's channels of one kind. Voice channel
-- ids are also their LiveKit room names, so this is what a kick has to
-- clear someone out of.
-- name: ListChannelIDsByKind :many
SELECT id FROM channels WHERE space_id = sqlc.arg(space_id)::uuid AND kind = sqlc.arg(kind)
ORDER BY position, created_at;

-- ListLinkableChannelsByIDs is which of a message's channel tokens name a
-- public text channel of its channel's space.
-- name: ListLinkableChannelsByIDs :many
SELECT id, name FROM channels
WHERE space_id = sqlc.arg(space_id)::uuid AND id = ANY (sqlc.arg(ids)::uuid[])
  AND NOT private AND kind = 1;

-- ListChannelNamesByIDs is the current names behind channel tokens, for
-- previews: public text channels only, as a kept link names, since a
-- message saved before links were checked can hold any channel's ID.
-- name: ListChannelNamesByIDs :many
SELECT id, name FROM channels
WHERE id = ANY (sqlc.arg(ids)::uuid[]) AND NOT private AND kind = 1;
