-- Alert counts: what the badges show. Owned by the chat module.
-- Only internal/chat may use these queries.

-- CountAlerts is, per channel of a space a person can read, text or
-- voice, how many of their mention and reply activity items are unread:
-- what is addressed to them and not yet read, by opening the place (only
-- the app moves a read marker, and moving one reads the items it passes)
-- or in Activity. A voice channel's chat counts like a text channel while
-- the channel is shown (with_voice, the instance's voice, and the space's
-- voice_enabled, as in ListSpacesByUser); a hidden one counts nothing. A
-- thread_reply item never counts, nor does anything in a direct message
-- (no space): every message in a conversation is addressed to them, and
-- unread_count is the number that matters there. Nothing counts in a
-- channel, space or thread they muted. The items themselves keep the
-- other rules: none is written for an author the person blocked, and
-- blocking deletes the ones already written (DeleteActivityForBlocked);
-- deleting a message deletes its items. One space with space_id, every
-- space without.
-- docs/architecture/messaging.md → Alert counts.
--
-- The work is bounded by the person's unread items
-- (activity_items_user_unread_idx), not by any channel's history.
-- name: CountAlerts :many
SELECT c.space_id, c.id AS channel_id, count(*)::int AS alert_count
FROM activity_items a
JOIN channels c ON c.id = a.channel_id
JOIN spaces s ON s.id = c.space_id
JOIN messages m ON m.id = a.message_id
WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
  AND a.kind IN ('mention', 'reply')
  AND (c.kind IN (1, 4) OR (c.kind = 2 AND sqlc.arg(with_voice)::bool AND s.voice_enabled))
  AND (sqlc.narg(space_id)::uuid IS NULL OR c.space_id = sqlc.narg(space_id)::uuid)
  AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = c.id AND cr.user_id = sqlc.arg(user_id)::uuid)
  AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = sqlc.arg(user_id)::uuid AND cm.channel_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = sqlc.arg(user_id)::uuid AND sm.space_id = c.space_id)
  AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = sqlc.arg(user_id)::uuid AND tm.root_message_id = m.thread_root_id)
GROUP BY c.space_id, c.id;
