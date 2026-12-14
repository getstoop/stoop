-- Activity items. Owned by the chat module.
-- Only internal/chat may use these queries.

-- CreateActivityItems writes one item of a kind for each recipient of
-- a message, in one statement (see chat.notify). Nothing is written for
-- a message deleted since it was sent: activity is recorded after the
-- send commits, and a tombstone's items go with it. An item whose
-- message the recipient's marker has already passed is born read: the
-- message is published before its activity is recorded, and a client
-- with the channel or thread on screen may have marked it read in
-- between. The rule is the one MarkChannelActivityRead and
-- MarkThreadActivityRead apply later.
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
    CASE WHEN (sqlc.arg('kind')::text <> 'thread_reply' AND m.in_channel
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

-- MarkActivityRead reads the named items. An id that no longer exists is
-- skipped: a refreshed entry takes a new id (UpsertUnreadActivityItems),
-- and a client still holding the old one loses nothing, since the entry
-- is read on the next tap or by the marker.
-- name: MarkActivityRead :exec
UPDATE activity_items SET read_at = now()
WHERE user_id = $1 AND read_at IS NULL AND id = ANY(sqlc.arg('ids')::uuid[]);

-- name: MarkAllActivityRead :exec
UPDATE activity_items SET read_at = now()
WHERE user_id = $1 AND read_at IS NULL;

-- MarkChannelActivityRead marks read a person's items about messages in
-- a channel's timeline at or before their stored channel read marker:
-- passing a message there is seeing it. A thread_reply item waits for its
-- thread's marker (MarkThreadActivityRead), since it stands for every
-- unread reply there, most of which the channel never shows. A dm item
-- goes with where its message is, as a mention does.
-- name: MarkChannelActivityRead :exec
UPDATE activity_items a SET read_at = now()
FROM channel_reads r, messages m
WHERE a.user_id = sqlc.arg(user_id) AND a.channel_id = sqlc.arg(channel_id)::uuid
  AND a.read_at IS NULL AND a.kind <> 'thread_reply'
  AND r.user_id = a.user_id AND r.channel_id = a.channel_id
  AND m.id = a.message_id AND m.in_channel
  AND a.message_id <= r.last_read_message_id;

-- MarkThreadActivityRead is MarkChannelActivityRead for a thread: items
-- of any kind about its replies at or before the person's thread read
-- marker. The person's unread items are few (activity_items_user_unread_idx),
-- so the channel and thread are filters over them.
-- name: MarkThreadActivityRead :exec
UPDATE activity_items a SET read_at = now()
FROM thread_reads r, messages m
WHERE a.user_id = sqlc.arg(user_id) AND a.channel_id = sqlc.arg(channel_id)::uuid
  AND a.read_at IS NULL
  AND r.user_id = a.user_id AND r.root_message_id = sqlc.arg(root_id)::uuid
  AND m.id = a.message_id AND m.thread_root_id = r.root_message_id
  AND a.message_id <= r.last_read_message_id;

-- LockActivityPlace serialises a channel's coalescing writes
-- (UpsertUnreadActivityItems, in chat.writeActivityItems) until the
-- transaction ends. Two at once would each read a recipient's unread
-- entry from their own snapshot; the second's UPDATE, waiting on the
-- row, re-checks the id the first changed, matches nothing, and writes
-- nothing (its snapshot says the entry exists, so none is created
-- either): a lost refresh. Taken first, the second's statement starts
-- after the first commits and sees the entry under its new id. The ids
-- are minted once the lock is held, so a refresh always moves an entry
-- to a greater id (clients ignore an arrival older than the entry they
-- hold). The transaction holds only this lock and the entry rows, never the
-- channel row, so there is no cycle with MarkChannelRead (ShareChannel,
-- then channel_reads and activity_items). 4207030 is this lock's
-- namespace; the others are in files.sql and jobs.sql.
-- name: LockActivityPlace :exec
SELECT pg_advisory_xact_lock(4207030, hashtext(sqlc.arg(channel_id)::text));

-- UpsertUnreadActivityItems is CreateActivityItems for a kind that
-- coalesces per channel, as a DM's alerts do (see chat.recordDM), or per
-- thread when thread_root_id is set: a recipient's newest unread item of
-- the kind there is pointed at the new message and stamped now, under the
-- fresh id the caller generated for them, so it sorts as new (the feed is
-- ordered by id; nothing references the old one); a recipient without one
-- gets a new item. Either is born read when the recipient's marker has
-- already passed the new message, by the rule CreateActivityItems
-- applies. Nothing is refreshed or written for a message deleted since it
-- was sent, as CreateActivityItems writes nothing.
-- name: UpsertUnreadActivityItems :many
WITH live AS (
    SELECT m.id, m.channel_id, m.in_channel, m.thread_root_id FROM messages m
    WHERE m.id = sqlc.arg('message_id')::uuid AND m.deleted_at IS NULL
), recipient AS (
    SELECT unnest(sqlc.arg('ids')::uuid[]) AS id, unnest(sqlc.arg('user_ids')::uuid[]) AS user_id
), unread AS (
    SELECT DISTINCT ON (a.user_id) a.id, a.user_id
    FROM activity_items a
    WHERE a.user_id = ANY(sqlc.arg('user_ids')::uuid[])
      AND a.channel_id = sqlc.arg('channel_id')::uuid
      AND a.kind = sqlc.arg('kind')::text
      AND a.read_at IS NULL
      AND (sqlc.narg('thread_root_id')::uuid IS NULL
           OR EXISTS (SELECT 1 FROM messages m
                      WHERE m.id = a.message_id AND m.thread_root_id = sqlc.narg('thread_root_id')::uuid))
    ORDER BY a.user_id, a.id DESC
), refreshed AS (
    UPDATE activity_items a
    SET id = r.id, message_id = m.id, actor_id = sqlc.arg('actor_id')::uuid, created_at = now(),
        read_at = CASE WHEN (sqlc.arg('kind')::text <> 'thread_reply' AND m.in_channel
                             AND EXISTS (SELECT 1 FROM channel_reads cr
                                         WHERE cr.user_id = r.user_id AND cr.channel_id = m.channel_id
                                           AND cr.last_read_message_id >= m.id))
                         OR (m.thread_root_id IS NOT NULL
                             AND EXISTS (SELECT 1 FROM thread_reads tr
                                         WHERE tr.user_id = r.user_id AND tr.root_message_id = m.thread_root_id
                                           AND tr.last_read_message_id >= m.id))
                       THEN now() END
    FROM unread u, recipient r, live m
    WHERE a.id = u.id AND r.user_id = u.user_id
    RETURNING a.id, a.user_id, a.kind, a.space_id, a.channel_id, a.message_id, a.actor_id, a.created_at, a.read_at, a.report_id, a.user_report_id
), created AS (
    INSERT INTO activity_items (id, user_id, kind, space_id, channel_id, message_id, actor_id, read_at)
    SELECT r.id, r.user_id, sqlc.arg('kind')::text, sqlc.narg('space_id')::uuid,
        sqlc.arg('channel_id')::uuid, m.id, sqlc.arg('actor_id')::uuid,
        CASE WHEN (sqlc.arg('kind')::text <> 'thread_reply' AND m.in_channel
                   AND EXISTS (SELECT 1 FROM channel_reads cr
                               WHERE cr.user_id = r.user_id AND cr.channel_id = m.channel_id
                                 AND cr.last_read_message_id >= m.id))
               OR (m.thread_root_id IS NOT NULL
                   AND EXISTS (SELECT 1 FROM thread_reads tr
                               WHERE tr.user_id = r.user_id AND tr.root_message_id = m.thread_root_id
                                 AND tr.last_read_message_id >= m.id))
             THEN now() END
    FROM recipient r, live m
    WHERE NOT EXISTS (SELECT 1 FROM unread u WHERE u.user_id = r.user_id)
    RETURNING id, user_id, kind, space_id, channel_id, message_id, actor_id, created_at, read_at, report_id, user_report_id
)
SELECT id, user_id, kind, space_id, channel_id, message_id, actor_id, created_at, read_at, report_id, user_report_id FROM refreshed
UNION ALL
SELECT id, user_id, kind, space_id, channel_id, message_id, actor_id, created_at, read_at, report_id, user_report_id FROM created;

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
-- read, refreshed under a new id, deleted, or out of reach since it was
-- heard. Same columns as ListActivity, so it renders the same way.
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
      END;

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
