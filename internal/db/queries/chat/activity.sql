-- Activity items. Owned by the chat module.
-- Only internal/chat may use these queries.

-- CreateActivityItems writes one item of a kind for each recipient of
-- a message, in one statement (see chat.notify): every kind is one item
-- per message, a direct message's and a thread reply's included, and the
-- list groups them when it is read. Nothing is written for
-- a message deleted since it was sent: activity is recorded after the
-- send commits, and a tombstone's items go with it. An item whose
-- message the recipient's marker has already passed is born read: the
-- message is published before its activity is recorded, and a client
-- with the channel or thread on screen may have marked it read in
-- between. The rule is the one MarkChannelActivityRead and
-- MarkThreadActivityRead apply later, a direct message's included: there
-- (no space) the channel's marker speaks for an item of any kind, about
-- a reply in a thread too, so one written after the conversation was
-- read past its message does not bring the conversation's card back.
-- name: CreateActivityItems :many
WITH live AS (
    SELECT m.id, m.channel_id, m.in_channel, m.thread_root_id FROM messages m
    WHERE m.id = sqlc.arg('message_id')::uuid AND m.deleted_at IS NULL
), recipient AS (
    SELECT unnest(sqlc.arg('ids')::uuid[]) AS id, unnest(sqlc.arg('user_ids')::uuid[]) AS user_id
)
INSERT INTO activity_items (id, user_id, kind, space_id, channel_id, message_id, actor_id, read_at)
SELECT r.id, r.user_id, sqlc.arg('kind')::text,
    sqlc.narg('space_id')::uuid, sqlc.arg('channel_id')::uuid, m.id, sqlc.arg('actor_id')::uuid,
    CASE WHEN ((sqlc.narg('space_id')::uuid IS NULL OR (sqlc.arg('kind')::text <> 'thread_reply' AND m.in_channel))
               AND EXISTS (SELECT 1 FROM channel_reads cr
                           WHERE cr.user_id = r.user_id AND cr.channel_id = m.channel_id
                             AND cr.last_read_message_id >= m.id))
           OR (m.thread_root_id IS NOT NULL
               AND EXISTS (SELECT 1 FROM thread_reads tr
                           WHERE tr.user_id = r.user_id AND tr.root_message_id = m.thread_root_id
                             AND tr.last_read_message_id >= m.id))
         THEN now() END
FROM recipient r, live m
RETURNING *;

-- ListActivity returns newest first with the message text for a
-- preview (NULL if the message has since been deleted) and its kind,
-- which words a poll's, and the recipient's effective mute for where
-- each item happened. An item from
-- a channel the recipient can no longer read is left out: its preview
-- shows the message as it now reads. A report item has no channel and no
-- message: it is listed while its holder moderates its space, which is
-- chat.ReportModerators' rule (a member whose role is admin or owner, or a
-- member who is a server admin, which the caller says in server_admin
-- since the users table is auth's) and while the caller's credential
-- covers messages.moderate (reads_reports), as ListMessageReports asks.
-- It is never muted, and carries the case's copy of the message for the
-- preview (report_text, report_first_file). A person report item has no
-- space either: it is listed while its holder is an active server admin
-- whose credential covers instance.users.manage, which the caller says in
-- reads_user_reports, as ListUserReports asks. It is never muted and has
-- no preview. CountUnreadActivity and GetPendingActivityItem apply the
-- same condition.
-- name: ListActivity :many
SELECT sqlc.embed(a), m.content AS message_content, COALESCE(m.kind, 0)::smallint AS message_kind,
    m.data AS message_data,
    m.thread_root_id AS message_thread_root_id,
    COALESCE((SELECT f.file_id::text FROM message_attachments f WHERE f.message_id = m.id ORDER BY f.position LIMIT 1), '')::text AS message_first_file_id,
    (a.report_id IS NULL AND a.user_report_id IS NULL
        AND (EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
            OR EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = a.user_id AND sm.space_id = a.space_id)
            OR EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)))::bool AS muted,
    rp.snapshot_text AS report_text,
    COALESCE(rp.snapshot_files[1], '')::text AS report_first_file
FROM activity_items a
LEFT JOIN messages m ON m.id = a.message_id
LEFT JOIN message_reports rp ON rp.id = a.report_id
WHERE a.user_id = $1
  AND CASE WHEN a.user_report_id IS NOT NULL
           THEN sqlc.arg(reads_user_reports)::bool
           WHEN a.report_id IS NULL
           THEN EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = a.user_id)
           ELSE sqlc.arg(reads_reports)::bool
                AND EXISTS (SELECT 1 FROM space_members sm
                            WHERE sm.space_id = a.space_id AND sm.user_id = a.user_id
                              AND (sm.role IN ('admin', 'owner') OR sqlc.arg(server_admin)::bool))
      END
  AND (sqlc.narg('before_id')::uuid IS NULL OR a.id < sqlc.narg('before_id')::uuid)
ORDER BY a.id DESC
LIMIT $2;

-- CountUnreadActivity counts what ListActivity would list.
-- name: CountUnreadActivity :one
SELECT count(*) FROM activity_items a
WHERE a.user_id = $1 AND a.read_at IS NULL
  AND CASE WHEN a.user_report_id IS NOT NULL
           THEN sqlc.arg(reads_user_reports)::bool
           WHEN a.report_id IS NULL
           THEN EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = a.user_id)
           ELSE sqlc.arg(reads_reports)::bool
                AND EXISTS (SELECT 1 FROM space_members sm
                            WHERE sm.space_id = a.space_id AND sm.user_id = a.user_id
                              AND (sm.role IN ('admin', 'owner') OR sqlc.arg(server_admin)::bool))
      END;

-- MarkActivityRead reads the named items and returns the ones it read.
-- An id that no longer exists (its message was deleted, say) is skipped,
-- and so is one already read.
-- name: MarkActivityRead :many
UPDATE activity_items SET read_at = now()
WHERE user_id = $1 AND read_at IS NULL AND id = ANY(sqlc.arg('ids')::uuid[])
RETURNING id;

-- name: MarkAllActivityRead :exec
UPDATE activity_items SET read_at = now()
WHERE user_id = $1 AND read_at IS NULL;

-- MarkChannelActivityRead marks read a person's items about messages in
-- a channel's timeline at or before their stored channel read marker:
-- passing a message there is seeing it. A thread_reply item waits for its
-- thread's marker (MarkThreadActivityRead): it is about a reply, which
-- is read in the thread even when it was also sent to the channel.
--
-- A direct message (no space) is the exception: there the marker reads
-- every item about a message at or before it, of any kind and in a
-- thread or not. Activity shows a conversation as one card, thread
-- replies included, and reading the conversation has to be able to clear
-- it. A reply in a thread there that is newer than the marker stays
-- unread until its thread's marker, or a later one of the channel's,
-- passes it.
-- name: MarkChannelActivityRead :exec
UPDATE activity_items a SET read_at = now()
FROM channel_reads r, messages m
WHERE a.user_id = sqlc.arg(user_id) AND a.channel_id = sqlc.arg(channel_id)::uuid
  AND a.read_at IS NULL
  AND r.user_id = a.user_id AND r.channel_id = a.channel_id
  AND m.id = a.message_id
  AND (a.space_id IS NULL OR (a.kind <> 'thread_reply' AND m.in_channel))
  AND a.message_id <= r.last_read_message_id;

-- MarkThreadActivityRead is MarkChannelActivityRead for a thread: items
-- of any kind about its replies at or before the person's thread read
-- marker. It reads the person's unread items (activity_items_user_unread_idx),
-- with the channel and thread as filters over them.
-- name: MarkThreadActivityRead :exec
UPDATE activity_items a SET read_at = now()
FROM thread_reads r, messages m
WHERE a.user_id = sqlc.arg(user_id) AND a.channel_id = sqlc.arg(channel_id)::uuid
  AND a.read_at IS NULL
  AND r.user_id = a.user_id AND r.root_message_id = sqlc.arg(root_id)::uuid
  AND m.id = a.message_id AND m.thread_root_id = r.root_message_id
  AND a.message_id <= r.last_read_message_id;

-- DeleteReadActivityBefore drops read items older than the
-- retention window; unread ones stay however old (see chat.SweepActivity).
-- name: DeleteReadActivityBefore :execrows
DELETE FROM activity_items WHERE read_at IS NOT NULL AND read_at < sqlc.arg(before)::timestamptz;

-- DeleteActivityForBlocked drops the alerts a block is meant to silence:
-- anything the blocked person caused, and anything in a direct message
-- they are part of. Without it a block leaves a badge nobody can clear —
-- the conversation is hidden from the blocker's list, so there is nothing
-- left to open and mark read. A report item stays, of a message or of a
-- person: a moderator hears of a report whoever filed it.
-- name: DeleteActivityForBlocked :execrows
DELETE FROM activity_items a
WHERE a.user_id = sqlc.arg(user_id)
  AND a.report_id IS NULL AND a.user_report_id IS NULL
  AND (a.actor_id = sqlc.arg(blocked_id)
    OR EXISTS (
      SELECT 1 FROM dm_members d
      WHERE d.channel_id = a.channel_id AND d.user_id = sqlc.arg(blocked_id)
    ));

-- DeleteActivityForChannel drops a person's alerts from a channel they
-- can no longer read: each keeps a preview of the message.
-- name: DeleteActivityForChannel :exec
DELETE FROM activity_items WHERE user_id = sqlc.arg(user_id) AND channel_id = sqlc.arg(channel_id)::uuid;

-- DeleteActivityForPrivateChannels drops a person's alerts from a space's
-- private channels when they leave the space. An alert shows its message
-- as it now reads, so one left behind would go on showing edits.
-- name: DeleteActivityForPrivateChannels :exec
DELETE FROM activity_items a USING channels c
WHERE a.user_id = sqlc.arg(user_id) AND c.id = a.channel_id
  AND c.space_id = sqlc.arg(space_id)::uuid AND c.private;

-- GetPendingActivityItem is one of ListActivity's rows, while the item
-- is still its recipient's, unread, and in a channel they can read: for
-- push, which reads it before every attempt and sends nothing for an item
-- read, deleted, or out of reach since it was heard. A dm or
-- thread_reply item is also no longer pending once the recipient has a
-- newer unread item of its kind in the same conversation or thread
-- (found among their unread items, activity_items_user_unread_idx): the
-- device shows one notification per place, so only the newest is worth
-- sending, and an older delivery retried late cannot take a newer
-- one's place. Same columns as ListActivity, so it renders the same way.
-- name: GetPendingActivityItem :one
SELECT sqlc.embed(a), m.content AS message_content, COALESCE(m.kind, 0)::smallint AS message_kind,
    m.data AS message_data,
    m.thread_root_id AS message_thread_root_id,
    COALESCE((SELECT f.file_id::text FROM message_attachments f WHERE f.message_id = m.id ORDER BY f.position LIMIT 1), '')::text AS message_first_file_id,
    (a.report_id IS NULL AND a.user_report_id IS NULL
        AND (EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
            OR EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = a.user_id AND sm.space_id = a.space_id)
            OR EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)))::bool AS muted,
    rp.snapshot_text AS report_text,
    COALESCE(rp.snapshot_files[1], '')::text AS report_first_file
FROM activity_items a
LEFT JOIN messages m ON m.id = a.message_id
LEFT JOIN message_reports rp ON rp.id = a.report_id
WHERE a.id = sqlc.arg(id)::uuid AND a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
  AND CASE WHEN a.user_report_id IS NOT NULL
           THEN sqlc.arg(reads_user_reports)::bool
           WHEN a.report_id IS NULL
           THEN EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = a.user_id)
           ELSE sqlc.arg(reads_reports)::bool
                AND EXISTS (SELECT 1 FROM space_members sm
                            WHERE sm.space_id = a.space_id AND sm.user_id = a.user_id
                              AND (sm.role IN ('admin', 'owner') OR sqlc.arg(server_admin)::bool))
      END
  AND NOT (a.kind IN ('dm', 'thread_reply')
           AND EXISTS (SELECT 1 FROM activity_items n
                       LEFT JOIN messages nm ON nm.id = n.message_id
                       WHERE n.user_id = a.user_id AND n.read_at IS NULL
                         AND n.kind = a.kind AND n.channel_id = a.channel_id AND n.id > a.id
                         AND (a.kind = 'dm' OR nm.thread_root_id = m.thread_root_id)));

-- RefreshReportActivityItems is a later filing on an open case, for the
-- moderators who still hold its item unread: the item names the newest
-- reporter and time, under the id it has, so nothing that points at it
-- (a client's copy, a push waiting to be sent) goes stale. An item
-- already read is left as it is. Run under the channel row, as every
-- write to a case is (chat.recordReportActivity).
-- name: RefreshReportActivityItems :exec
UPDATE activity_items SET actor_id = sqlc.arg(actor_id)::uuid, created_at = now()
WHERE report_id = sqlc.arg(report_id)::uuid
  AND user_id = ANY(sqlc.arg(user_ids)::uuid[])
  AND read_at IS NULL;

-- CreateReportActivityItems writes a case's item for each moderator who
-- has none, and returns those: one item per case per moderator
-- (activity_items_report_idx). It carries the space and the reporter and
-- no channel or message.
-- name: CreateReportActivityItems :many
INSERT INTO activity_items (id, user_id, kind, space_id, report_id, actor_id)
SELECT r.id, r.user_id, 'report', sqlc.arg('space_id')::uuid, sqlc.arg('report_id')::uuid, sqlc.arg('actor_id')::uuid
FROM (SELECT unnest(sqlc.arg('ids')::uuid[]) AS id, unnest(sqlc.arg('user_ids')::uuid[]) AS user_id) r
ON CONFLICT (report_id, user_id) WHERE report_id IS NOT NULL DO NOTHING
RETURNING *;

-- DeleteReportActivityForSpace drops a person's report items for a space
-- they no longer moderate: each previews a message they may have no way
-- to read.
-- name: DeleteReportActivityForSpace :exec
DELETE FROM activity_items
WHERE user_id = sqlc.arg(user_id) AND space_id = sqlc.arg(space_id)::uuid AND report_id IS NOT NULL;
