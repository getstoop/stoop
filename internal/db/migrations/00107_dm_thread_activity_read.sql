-- +goose Up
-- Owned by the chat module (activity_items, thread_reads).
--
-- A thread in a direct message is now a thread as one in a space is
-- (docs/architecture/messaging.md → Threads): its items are on its own
-- card on Activity's Threads tab, red there for any unread item, and the
-- conversation's marker reads only what its timeline showed, a reply also
-- sent there included, moving each thread's marker across the leading run
-- of such replies. This applies those rules to the rows that exist, in
-- direct messages only (no space), so the new rules hold from the upgrade
-- forward with no badges for old thread replies and nothing lost that is
-- unread by them. Items in spaces, and items about messages outside a
-- thread, are not touched.
--
-- 1. An item of any kind about a reply sent only to a thread is read.
--    Before, the conversation's card took it and reading the conversation
--    read it; left unread, it would surface as a red card and badge for a
--    reply long since seen there. A group member outside the thread holds
--    dm items of this kind that the new rules no longer write.
-- 2. An item of any kind about a reply also sent to the conversation is
--    read when the person's marker there is at or past it, as the new
--    marker rule would have read it; one past the marker stays unread.
-- 3. Each person's thread marker in a conversation moves across the
--    leading run of replies the timeline showed them, at or before their
--    marker there, stopping before the first live reply by someone else
--    sent only to the thread (AdvanceShownThreadReads' rule), so the
--    thread's line does not count replies already seen.
--
-- Each statement touches only unread rows or markers behind, and only in
-- direct messages, so a second run changes nothing. Expand-only: an
-- older binary reads an item read as read, and a marker that moved
-- forward, so the floor stays.
UPDATE activity_items a SET read_at = now()
FROM messages m
WHERE a.read_at IS NULL
  AND a.space_id IS NULL
  AND m.id = a.message_id
  AND m.thread_root_id IS NOT NULL
  AND (NOT m.in_channel
       OR EXISTS (SELECT 1 FROM channel_reads r
                  WHERE r.user_id = a.user_id AND r.channel_id = a.channel_id
                    AND r.last_read_message_id >= m.id));

INSERT INTO thread_reads AS tr (user_id, root_message_id, last_read_message_id)
SELECT DISTINCT ON (seen.user_id, r.thread_root_id) seen.user_id, r.thread_root_id, r.id
FROM channels c
JOIN channel_reads seen ON seen.channel_id = c.id
JOIN messages r ON r.channel_id = c.id AND r.in_channel AND r.thread_root_id IS NOT NULL
               AND r.id <= seen.last_read_message_id
LEFT JOIN thread_reads mark ON mark.user_id = seen.user_id AND mark.root_message_id = r.thread_root_id
WHERE c.space_id IS NULL
  AND r.id > COALESCE(mark.last_read_message_id, r.thread_root_id)
  AND NOT EXISTS (
    SELECT 1 FROM messages hidden
    WHERE hidden.thread_root_id = r.thread_root_id
      AND hidden.id > COALESCE(mark.last_read_message_id, r.thread_root_id) AND hidden.id < r.id
      AND NOT hidden.in_channel AND hidden.deleted_at IS NULL
      AND hidden.author_id <> seen.user_id)
ORDER BY seen.user_id, r.thread_root_id, r.id DESC
ON CONFLICT (user_id, root_message_id) DO UPDATE
SET last_read_message_id = EXCLUDED.last_read_message_id, updated_at = now()
WHERE tr.last_read_message_id < EXCLUDED.last_read_message_id;

-- +goose Down
-- Nothing to undo: which items were unread and where the thread markers
-- stood before are not kept, and a read stays read for any release.
SELECT 1;
