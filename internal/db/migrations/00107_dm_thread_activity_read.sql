-- +goose Up
-- Owned by the chat module (activity_items).
--
-- A thread in a direct message is now a thread as one in a space is
-- (docs/architecture/messaging.md → Threads): its items are on its own
-- card on Activity's Threads tab, red there for any unread item since
-- everything in a conversation is addressed to the reader, and only the
-- thread's marker reads them. Before, the conversation's card took them
-- and reading the conversation read them. Left as they are, the ones
-- still unread would now surface as red cards on Threads and, after the
-- next change, on the Messages badge, for replies long since seen in
-- the conversation. This reads every unread item about a reply in a
-- thread in a direct message (no space), of any kind; the new rule
-- applies from the upgrade forward. Items in a space are not touched.
--
-- One statement over the unread rows alone, the ones a person has
-- waiting rather than the whole history, and it locks only the rows it
-- changes: read items and every space's are left alone.
--
-- Expand-only: an older binary reads an item read as read, so the floor
-- stays.
UPDATE activity_items a SET read_at = now()
FROM messages m
WHERE a.read_at IS NULL
  AND a.space_id IS NULL
  AND m.id = a.message_id
  AND m.thread_root_id IS NOT NULL;

-- +goose Down
-- Nothing to undo: which items were unread before is not kept, and an
-- item read stays read for any release.
SELECT 1;
