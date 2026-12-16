-- +goose Up
-- Owned by the chat module (activity_items).
--
-- A channel's and a space's alert count is the person's unread mention
-- and reply items (CountAlerts, docs/architecture/messaging.md → Alert
-- counts). An item can be unread behind the marker of the place it is
-- about: a marker moved by a credential that does not cover
-- activity.read leaves the items it passes. Counted now, such an item
-- would show a badge that opening the channel does not clear, since a
-- client asks to mark read only what is past the marker. This reads
-- every one by the rule MarkChannelActivityRead and
-- MarkThreadActivityRead apply when a marker moves: the channel's marker
-- reads an item about a message its timeline shows (any item in a direct
-- message, which has no space), and a thread's marker an item about a
-- reply in it.
--
-- Expand-only: an older binary reads an item read as read, so the floor
-- stays.
UPDATE activity_items a SET read_at = now()
FROM messages m
WHERE a.read_at IS NULL AND a.kind IN ('mention', 'reply')
  AND m.id = a.message_id
  AND (((a.space_id IS NULL OR m.in_channel)
        AND EXISTS (SELECT 1 FROM channel_reads r
                    WHERE r.user_id = a.user_id AND r.channel_id = a.channel_id
                      AND r.last_read_message_id >= a.message_id))
    OR (m.thread_root_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM thread_reads t
                    WHERE t.user_id = a.user_id AND t.root_message_id = m.thread_root_id
                      AND t.last_read_message_id >= a.message_id)));

-- +goose Down
-- Nothing to undo: which items were unread before is not kept, and an
-- item read stays read for any release.
SELECT 1;
