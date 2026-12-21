-- Thread mutes and read markers (STOOP-433). Owned by the chat module.
-- Only internal/chat may use these queries. docs/architecture/messaging.md.

-- MuteThread mutes a thread whose root is still shown: live, or a
-- placeholder with live replies. The handler checked the root before
-- this write, and a delete can commit in between.
-- name: MuteThread :exec
INSERT INTO thread_mutes (user_id, root_message_id)
SELECT sqlc.arg(user_id)::uuid, m.id FROM messages m
WHERE m.id = sqlc.arg(root_message_id)::uuid
  AND (m.deleted_at IS NULL OR EXISTS (SELECT 1 FROM threads t WHERE t.root_message_id = m.id))
ON CONFLICT DO NOTHING;

-- name: UnmuteThread :exec
DELETE FROM thread_mutes WHERE user_id = $1 AND root_message_id = $2;

-- DeleteThreadViewerRows drops every person's mute and read marker for a
-- thread nobody is shown any more: its root is a tombstone with no live
-- reply. A hard delete used to cascade them.
-- name: DeleteThreadViewerRows :exec
WITH mutes AS (DELETE FROM thread_mutes WHERE root_message_id = sqlc.arg(root_id)::uuid)
DELETE FROM thread_reads WHERE root_message_id = sqlc.arg(root_id)::uuid;

-- ListThreadMutes is Profile → Muted's threads, newest mute first, in
-- channels the person can still read; the caller drops hidden voice
-- channels, as accessChannel does. A root nobody is shown (a tombstone
-- with no live reply) is left out, as GetMessage leaves it out.
-- name: ListThreadMutes :many
SELECT sqlc.embed(m), sqlc.embed(c)
FROM thread_mutes tm
JOIN message_with_reply m ON m.id = tm.root_message_id
JOIN channels c ON c.id = m.channel_id
WHERE tm.user_id = $1
  AND (m.deleted_at IS NULL OR EXISTS (SELECT 1 FROM threads t WHERE t.root_message_id = m.id))
  AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = c.id AND cr.user_id = $1)
ORDER BY tm.created_at DESC
LIMIT 200;

-- MarkThreadRead moves a read marker forward only, and returns where it
-- ends up.
-- name: MarkThreadRead :one
INSERT INTO thread_reads (user_id, root_message_id, last_read_message_id)
VALUES ($1, $2, $3)
ON CONFLICT (user_id, root_message_id) DO UPDATE
SET last_read_message_id = GREATEST(thread_reads.last_read_message_id, EXCLUDED.last_read_message_id),
    updated_at = now()
RETURNING last_read_message_id;

-- AdvanceShownThreadReads moves a person's thread markers in a direct
-- message across what its timeline showed them, after their marker
-- there moved from since (the nil id: it had none) to until. A thread's marker
-- moves to its newest reply r that is in the timeline, at or before
-- until and after since, when every reply between the thread's marker
-- (its root, with none) and r was shown in the timeline too: the marker
-- crosses a leading run of shown replies and stops before the first
-- reply sent only to the thread, so it never reads a reply nobody
-- showed. A tombstone and the person's own reply do not break the run,
-- as ThreadViewerStates' unread count leaves them out: the line counts
-- nothing once the run covers what it counts. Only replies the move
-- passed are candidates (the timeline index over (since, until]), so
-- its cost follows the move, not the conversation's length. A marker
-- only moves forward; a muted thread moves as MarkThreadRead moves it.
-- Each moved marker comes back.
-- name: AdvanceShownThreadReads :many
INSERT INTO thread_reads AS tr (user_id, root_message_id, last_read_message_id)
SELECT DISTINCT ON (r.thread_root_id) sqlc.arg(user_id)::uuid, r.thread_root_id, r.id
FROM messages r
LEFT JOIN thread_reads mark ON mark.user_id = sqlc.arg(user_id)::uuid AND mark.root_message_id = r.thread_root_id
WHERE r.channel_id = sqlc.arg(channel_id)::uuid AND r.in_channel AND r.thread_root_id IS NOT NULL
  AND r.id > sqlc.arg(since)::uuid
  AND r.id <= sqlc.arg(until)::uuid
  AND r.id > COALESCE(mark.last_read_message_id, r.thread_root_id)
  AND NOT EXISTS (
    SELECT 1 FROM messages hidden
    WHERE hidden.thread_root_id = r.thread_root_id
      AND hidden.id > COALESCE(mark.last_read_message_id, r.thread_root_id) AND hidden.id < r.id
      AND NOT hidden.in_channel AND hidden.deleted_at IS NULL
      AND hidden.author_id <> sqlc.arg(user_id)::uuid)
ORDER BY r.thread_root_id, r.id DESC
ON CONFLICT (user_id, root_message_id) DO UPDATE
SET last_read_message_id = EXCLUDED.last_read_message_id, updated_at = now()
WHERE tr.last_read_message_id < EXCLUDED.last_read_message_id
RETURNING tr.root_message_id, tr.last_read_message_id;

-- ContinueShownThreadRead is AdvanceShownThreadReads from the thread's
-- side, for MarkThreadRead in a direct message: once the thread's marker
-- has moved, it goes on across the leading run of replies the timeline
-- showed the person, those at or before their marker in the
-- conversation, and stops before the first reply sent only to the
-- thread, by the same rule. It closes a run the conversation's marker
-- passed while an unread reply kept in the thread blocked it. It is its
-- own statement, not AdvanceShownThreadReads with a root, so each keeps
-- the index its candidates come from: this one the thread's replies
-- (messages_thread_idx), that one the stretch of timeline a move passed
-- (messages_channel_timeline_idx). The moved marker comes back, none
-- when it did not move.
-- name: ContinueShownThreadRead :many
INSERT INTO thread_reads AS tr (user_id, root_message_id, last_read_message_id)
SELECT mark.user_id, mark.root_message_id, r.id
FROM thread_reads mark
JOIN messages r ON r.thread_root_id = mark.root_message_id
JOIN channel_reads seen ON seen.user_id = mark.user_id AND seen.channel_id = r.channel_id
WHERE mark.user_id = sqlc.arg(user_id)::uuid AND mark.root_message_id = sqlc.arg(root_id)::uuid
  AND r.in_channel AND r.id > mark.last_read_message_id AND r.id <= seen.last_read_message_id
  AND NOT EXISTS (
    SELECT 1 FROM messages hidden
    WHERE hidden.thread_root_id = mark.root_message_id
      AND hidden.id > mark.last_read_message_id AND hidden.id < r.id
      AND NOT hidden.in_channel AND hidden.deleted_at IS NULL
      AND hidden.author_id <> mark.user_id)
ORDER BY r.id DESC
LIMIT 1
ON CONFLICT (user_id, root_message_id) DO UPDATE
SET last_read_message_id = EXCLUDED.last_read_message_id, updated_at = now()
WHERE tr.last_read_message_id < EXCLUDED.last_read_message_id
RETURNING tr.last_read_message_id;

-- ThreadViewerStates is one person's view of each root: whether they are
-- in its thread (started it, replied, or were @mentioned by name in it;
-- @channel and @here don't count; in a conversation of two, both are in
-- every thread), whether they muted it, and how many
-- replies by others came after their read marker. A deleted reply is a
-- tombstone and counts for nothing here. at_you is an Activity thread
-- card's (ListActivityCards): an unread mention or reply item of theirs
-- in the thread, or in a direct message (no space) any unread item but
-- a dm item, which is the conversation's card's (ListActivityCards).
-- root_seq is the root's seq, which a reply or a reply's delete moves:
-- read in the same transaction as the rest, it says which thread changes
-- the count takes in.
-- name: ThreadViewerStates :many
SELECT r.id AS root_id, r.seq AS root_seq,
    (r.author_id = sqlc.arg(user_id)::uuid
     OR EXISTS (SELECT 1 FROM messages m
                WHERE m.thread_root_id = r.id AND m.author_id = sqlc.arg(user_id)::uuid AND m.deleted_at IS NULL)
     OR EXISTS (SELECT 1 FROM message_mentions mm JOIN messages m ON m.id = mm.message_id
                WHERE mm.user_id = sqlc.arg(user_id)::uuid
                  AND (m.id = r.id OR m.thread_root_id = r.id)
                  AND NOT m.mentions_entire_channel AND NOT m.mentions_here)
     OR EXISTS (SELECT 1 FROM dm_members d
                WHERE d.channel_id = r.channel_id AND d.user_id = sqlc.arg(user_id)::uuid
                  AND (SELECT count(*) FROM dm_members p WHERE p.channel_id = r.channel_id) = 2))::bool AS participating,
    EXISTS (SELECT 1 FROM thread_mutes tm
            WHERE tm.user_id = sqlc.arg(user_id)::uuid AND tm.root_message_id = r.id)::bool AS muted,
    (SELECT count(*) FROM messages m
     WHERE m.thread_root_id = r.id AND m.author_id <> sqlc.arg(user_id)::uuid AND m.deleted_at IS NULL
       AND m.id > COALESCE((SELECT tr.last_read_message_id FROM thread_reads tr
                            WHERE tr.user_id = sqlc.arg(user_id)::uuid AND tr.root_message_id = r.id),
                           '00000000-0000-0000-0000-000000000000'::uuid))::int AS unread_count,
    EXISTS (SELECT 1 FROM activity_items a JOIN messages m ON m.id = a.message_id
            WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
              AND (a.kind IN ('mention', 'reply') OR (a.space_id IS NULL AND a.kind <> 'dm')) AND m.thread_root_id = r.id)::bool AS at_you
FROM messages r
WHERE r.id = ANY(sqlc.arg(root_ids)::uuid[]);

-- name: ThreadLastReply :one
SELECT last_reply_id FROM threads WHERE root_message_id = $1;
