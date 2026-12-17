-- Alert counts: what the badges show. Owned by the chat module.
-- Only internal/chat may use these queries.

-- CountAlerts is, per text channel of a space a person can read, how
-- many of their mention and reply activity items are unread: what is
-- addressed to them and not yet read, by opening the place (only the app
-- moves a read marker, and moving one reads the items it passes) or in
-- Activity. A thread_reply item never counts, nor does anything in a
-- voice channel's chat or a direct message (not a text channel): every
-- message in a conversation is addressed to them, and unread_count is
-- the number that matters there. Nothing counts in a channel, space or
-- thread they muted. The items themselves keep the other rules: none is
-- written for an author the person blocked, and blocking deletes the
-- ones already written (DeleteActivityForBlocked); deleting a message
-- deletes its items. One space with space_id, every space without.
-- docs/architecture/messaging.md → Alert counts.
--
-- The work is bounded by the person's unread items
-- (activity_items_user_unread_idx), not by any channel's history.
-- name: CountAlerts :many
SELECT c.space_id, c.id AS channel_id, count(*)::int AS alert_count
FROM activity_items a
JOIN channels c ON c.id = a.channel_id
JOIN messages m ON m.id = a.message_id
WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
  AND a.kind IN ('mention', 'reply')
  AND c.kind = 1
  AND (sqlc.narg(space_id)::uuid IS NULL OR c.space_id = sqlc.narg(space_id)::uuid)
  AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = c.id AND cr.user_id = sqlc.arg(user_id)::uuid)
  AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = sqlc.arg(user_id)::uuid AND cm.channel_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = sqlc.arg(user_id)::uuid AND sm.space_id = c.space_id)
  AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = sqlc.arg(user_id)::uuid AND tm.root_message_id = m.thread_root_id)
GROUP BY c.space_id, c.id;
