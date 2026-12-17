-- Reaction cards: the Activity sidebar's Reactions tab, a person's
-- messages that others reacted to, read straight from the reactions.
-- It keeps no read state. Owned by the chat module.
-- Only internal/chat may use these queries.

-- ListReactionCards is the person's messages that someone else reacted
-- to since since, newest such reaction first, at most card_limit. The
-- plan joins their messages (messages_author_idx) with the window's
-- reactions (message_reactions_recent_idx). Left out: a message in a
-- channel the person can no longer read, and one in a channel, space or
-- thread they muted. Someone they blocked is left out as Activity leaves
-- them out (DeleteActivityForBlocked): their reactions count for
-- nothing, and a direct message they are in, which the person's list
-- hides, has no cards. A deleted message has no reactions
-- (TombstoneMessage removes them), so it never has a card. latest_at is
-- the newest counted reaction: when any is in the window, the newest is
-- too.
-- name: ListReactionCards :many
SELECT m.id, m.channel_id, c.space_id, m.thread_root_id, m.content, m.kind, m.data,
    COALESCE((SELECT f.file_id::text FROM message_attachments f WHERE f.message_id = m.id ORDER BY f.position LIMIT 1), '')::text AS first_file_id,
    max(r.created_at)::timestamptz AS latest_at
FROM messages m
JOIN message_reactions r ON r.message_id = m.id AND r.user_id <> sqlc.arg(user_id)::uuid AND r.created_at >= sqlc.arg(since)::timestamptz
    AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = sqlc.arg(user_id)::uuid AND b.blocked_id = r.user_id)
JOIN channels c ON c.id = m.channel_id
WHERE m.author_id = sqlc.arg(user_id)::uuid
  AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = m.channel_id AND cr.user_id = sqlc.arg(user_id)::uuid)
  AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = sqlc.arg(user_id)::uuid AND cm.channel_id = m.channel_id)
  AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = sqlc.arg(user_id)::uuid AND sm.space_id = c.space_id)
  AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = sqlc.arg(user_id)::uuid AND tm.root_message_id = m.thread_root_id)
  AND NOT EXISTS (
    SELECT 1 FROM dm_members d JOIN user_blocks b ON b.blocked_id = d.user_id AND b.blocker_id = sqlc.arg(user_id)::uuid
    WHERE d.channel_id = m.channel_id
  )
GROUP BY m.id, c.space_id
ORDER BY latest_at DESC, m.id DESC
LIMIT sqlc.arg(card_limit)::int;

-- ListCardReactions is every reaction on the given messages by someone
-- other than the person and not blocked by them, each message's in the
-- order they were added.
-- name: ListCardReactions :many
SELECT message_id, emoji, user_id, created_at
FROM message_reactions
WHERE message_id = ANY(sqlc.arg(message_ids)::uuid[]) AND user_id <> sqlc.arg(user_id)::uuid
  AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = sqlc.arg(user_id)::uuid AND b.blocked_id = message_reactions.user_id)
ORDER BY message_id, created_at, user_id, emoji;
