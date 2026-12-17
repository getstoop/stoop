-- +goose Up
-- Owned by the chat module (activity_items).
--
-- Only a sign-in session moves a read marker, and moving one reads the
-- activity it passes (docs/architecture/messaging.md → Reads and
-- unreads). Before that a token could move a marker and leave the items
-- behind it unread, and a channel's red count is its unread mention and
-- reply items: such an item would show a badge that opening the channel
-- does not clear, since a client asks to mark read only what is past
-- the marker. This reads every item a marker has already passed, by the
-- rules MarkChannelActivityRead and MarkThreadActivityRead apply when
-- one moves: a channel's marker reads an item about a message its
-- timeline shows, other than a thread_reply (in a direct message, which
-- has no space, any item); a thread's marker reads any item about a
-- reply in it.
--
-- Expand-only: an older binary reads an item read as read, so the floor
-- stays.
UPDATE activity_items a SET read_at = now()
FROM messages m
WHERE a.read_at IS NULL
  AND m.id = a.message_id
  AND (((a.space_id IS NULL OR (a.kind <> 'thread_reply' AND m.in_channel))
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
