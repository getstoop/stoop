-- Activity cards: a person's activity items grouped by place when the
-- list is read. Owned by the chat module.
-- Only internal/chat may use these queries.

-- ListActivityCards is one tab of the Activity sidebar: the person's
-- items, each with the card it belongs to. Go folds the rows into cards
-- (chat.ListActivityCards); they come card by card, unread cards first,
-- the newest card first in each half, and newest first inside a card.
--
-- An item's card is its place. When its message is in a thread, the
-- thread, in a space or a direct message, for every kind but dm. A dm
-- item is the conversation's, whatever its message's thread: it is
-- written only for someone outside the thread, about a reply also sent
-- to the conversation, which is a conversation message to them. Else in
-- a direct message (no space) the conversation, a mention there
-- included. Else the channel and the person who wrote, with unread and
-- read items apart. card_ref is what tells one card from another in a
-- channel: the thread's root, the channel itself for a direct message,
-- or the actor. The Threads tab holds the thread cards, For you the
-- other two kinds.
--
-- Unread items are read from activity_items_user_unread_idx and read ones
-- no older than since (a UUIDv7 bound, so by creation time) from
-- activity_items_user_recent_idx. A report or person report has no
-- message, so the join to messages leaves it out. Left out too: an item
-- from a channel the person can no longer read, and one from a channel,
-- space or thread they muted.
--
-- A card carries its newest item_limit items: unread ones while it holds
-- any, else read ones. Its first row is the card's line, and the cards
-- are ordered by it. item_count and new_count count the whole card,
-- at_you says it holds an unread mention or reply, or in a direct
-- message any unread item (everything there is addressed to the
-- person), and
-- first_unread_message_id is the oldest message among its unread items
-- (among all of them when nothing is unread; Go keeps it for an unread
-- thread). That goes by the message's id, as a thread's pages do: an
-- item is written after its message is saved, so two replies sent at
-- once can have items in the other order. Every unread card is listed up
-- to unread_card_limit, and the newest read_card_limit read ones.
-- name: ListActivityCards :many
WITH picked AS (
    SELECT u.id, u.kind, u.space_id, u.channel_id, u.message_id, u.actor_id, u.created_at, u.read_at
    FROM activity_items u
    WHERE u.user_id = sqlc.arg(user_id)::uuid AND u.read_at IS NULL
    UNION ALL
    SELECT r.id, r.kind, r.space_id, r.channel_id, r.message_id, r.actor_id, r.created_at, r.read_at
    FROM activity_items r
    WHERE r.user_id = sqlc.arg(user_id)::uuid AND r.read_at IS NOT NULL AND r.id >= sqlc.arg(since)::uuid
), item AS (
    SELECT a.id, a.kind, a.space_id, a.channel_id, a.message_id, a.actor_id, a.created_at, a.read_at,
        m.thread_root_id, m.content AS message_content, m.kind AS message_kind, m.data AS message_data,
        m.mentions_entire_channel, m.mentions_here,
        CASE WHEN m.thread_root_id IS NOT NULL AND a.kind <> 'dm' THEN 'thread' WHEN a.space_id IS NULL THEN 'dm' ELSE 'mentions' END AS card_kind,
        CASE WHEN m.thread_root_id IS NOT NULL AND a.kind <> 'dm' THEN m.thread_root_id WHEN a.space_id IS NULL THEN a.channel_id ELSE a.actor_id END AS card_ref,
        (a.space_id IS NOT NULL AND m.thread_root_id IS NULL AND a.read_at IS NULL) AS card_split
    FROM picked a
    JOIN messages m ON m.id = a.message_id
    WHERE (m.thread_root_id IS NOT NULL AND a.kind <> 'dm') = sqlc.arg(threads)::bool
      AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = sqlc.arg(user_id)::uuid)
      AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = sqlc.arg(user_id)::uuid AND cm.channel_id = a.channel_id)
      AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = sqlc.arg(user_id)::uuid AND sm.space_id = a.space_id)
      AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = sqlc.arg(user_id)::uuid AND tm.root_message_id = m.thread_root_id)
), placed AS (
    SELECT item.*,
        count(*) OVER card AS item_count,
        count(*) FILTER (WHERE item.read_at IS NULL) OVER card AS new_count,
        bool_or(item.read_at IS NULL AND (item.kind IN ('mention', 'reply') OR item.space_id IS NULL)) OVER card AS at_you,
        first_value(item.id) OVER (card ORDER BY (item.read_at IS NOT NULL), item.id DESC) AS head_id,
        first_value(item.message_id) OVER (card ORDER BY (item.read_at IS NOT NULL), item.message_id) AS first_unread_message_id,
        row_number() OVER (card ORDER BY (item.read_at IS NOT NULL), item.id DESC) AS position
    FROM item
    WINDOW card AS (PARTITION BY item.channel_id, item.card_ref, item.card_split)
), ranked AS (
    SELECT placed.*,
        dense_rank() OVER (PARTITION BY placed.new_count > 0 ORDER BY placed.head_id DESC) AS card_rank
    FROM placed
)
SELECT c.id, c.kind, c.space_id, c.channel_id, c.message_id, c.actor_id, c.created_at, c.read_at,
    c.thread_root_id AS message_thread_root_id, c.message_content, c.message_kind, c.message_data,
    COALESCE((SELECT f.file_id::text FROM message_attachments f WHERE f.message_id = c.message_id ORDER BY f.position LIMIT 1), '')::text AS message_first_file_id,
    c.mentions_entire_channel, c.mentions_here,
    c.card_kind::text AS card_kind, c.card_ref::uuid AS card_ref,
    c.first_unread_message_id::uuid AS first_unread_message_id,
    c.item_count::int AS item_count, c.new_count::int AS new_count, c.at_you::bool AS at_you
FROM ranked c
WHERE c.card_rank <= CASE WHEN c.new_count > 0 THEN sqlc.arg(unread_card_limit)::int ELSE sqlc.arg(read_card_limit)::int END
  AND c.position <= sqlc.arg(item_limit)::int
  AND (c.new_count = 0 OR c.read_at IS NULL)
ORDER BY (c.new_count > 0) DESC, c.head_id DESC, c.position;

-- ListActivityThreadRoots is the root messages of thread cards, for the
-- line each card shows of its root. A deleted root is still a row, with
-- no text.
-- name: ListActivityThreadRoots :many
SELECT m.id, m.content, m.kind, m.data,
    COALESCE((SELECT f.file_id::text FROM message_attachments f WHERE f.message_id = m.id ORDER BY f.position LIMIT 1), '')::text AS first_file_id
FROM messages m
WHERE m.id = ANY(sqlc.arg(ids)::uuid[]);

-- ActivityAlerts is what the Activity badges show, over the unread
-- items ListActivityCards would list on either tab, with no ceiling:
-- for_you says a direct message's, mentions' or replies' card is unread,
-- threads_unread that a thread's is, and threads_alert that a thread
-- holds an unread mention of the person or reply to them, or that a
-- thread in a direct message holds any unread item on its card, which
-- is what sets its card's at_you. A dm item is For you's wherever its
-- message is, as ListActivityCards places it. Each is its own check, which stops at the first
-- item it finds.
-- name: ActivityAlerts :one
SELECT
    EXISTS (
        SELECT 1 FROM activity_items a JOIN messages m ON m.id = a.message_id
        WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
          AND (m.thread_root_id IS NULL OR a.kind = 'dm')
          AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = a.user_id)
          AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
          AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = a.user_id AND sm.space_id = a.space_id)
          AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)
    )::bool AS for_you,
    EXISTS (
        SELECT 1 FROM activity_items a JOIN messages m ON m.id = a.message_id
        WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
          AND m.thread_root_id IS NOT NULL AND (a.kind IN ('mention', 'reply') OR (a.space_id IS NULL AND a.kind <> 'dm'))
          AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = a.user_id)
          AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
          AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = a.user_id AND sm.space_id = a.space_id)
          AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)
    )::bool AS threads_alert,
    EXISTS (
        SELECT 1 FROM activity_items a JOIN messages m ON m.id = a.message_id
        WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
          AND m.thread_root_id IS NOT NULL AND a.kind <> 'dm'
          AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = a.user_id)
          AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
          AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = a.user_id AND sm.space_id = a.space_id)
          AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)
    )::bool AS threads_unread;

-- MarkActivityTabRead is Mark all read for one tab: the unread items
-- whose card is a thread's, in a space or a direct message (threads), or
-- a direct message's or a channel's (not threads), so neither tab reads
-- the other's. On For you, direct_messages narrows it to one
-- section: true reads the direct messages' items alone, false the
-- channels' mentions and replies alone, and NULL both. A report has no
-- message and is left alone. Items from a muted place are read with the
-- rest: nothing lists them. It returns the messages of the direct
-- messages' items it read, for the markers chat.MarkActivityRead moves.
-- With up_to_id it reads only the items at or before it.
-- name: MarkActivityTabRead :many
WITH done AS (
    UPDATE activity_items a SET read_at = now()
    FROM messages m
    WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
      AND m.id = a.message_id
      AND (m.thread_root_id IS NOT NULL AND a.kind <> 'dm') = sqlc.arg(threads)::bool
      AND (sqlc.narg(direct_messages)::bool IS NULL OR (a.space_id IS NULL) = sqlc.narg(direct_messages)::bool)
      AND (sqlc.narg(up_to_id)::uuid IS NULL OR a.id <= sqlc.narg(up_to_id)::uuid)
    RETURNING a.message_id, a.space_id
)
SELECT done.message_id::uuid FROM done WHERE done.space_id IS NULL;

-- ListActivityConversations is the direct messages, in id order, where
-- a person has an unread item and has not muted the conversation.
-- Marking the direct messages read in Activity moves their markers, a
-- conversation's on For you and its threads' on Threads
-- (chat.MarkActivityRead), and takes these rows first. A conversation
-- is never left (its members stay), and a reply in a thread they muted
-- moves no marker (AdvanceConversationReads and
-- AdvanceConversationThreadReads leave it out), so neither needs asking
-- here.
-- name: ListActivityConversations :many
SELECT DISTINCT a.channel_id::uuid AS channel_id
FROM activity_items a
WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL AND a.space_id IS NULL
  AND a.channel_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
ORDER BY 1;

-- AdvanceConversationReads moves a person's read marker in each of the
-- named conversations to the newest message of message_ids its timeline
-- shows (in_channel), leaving out a reply in a thread they muted. A
-- marker never moves back, and only the markers that moved come back.
-- message_ids are the messages whose items the request read: a message
-- that arrived after it stays unread. Each comes back with where it was
-- before (the nil id with none), as UpsertChannelRead says it.
-- name: AdvanceConversationReads :many
INSERT INTO channel_reads AS cr (user_id, channel_id, last_read_message_id)
SELECT DISTINCT ON (m.channel_id) sqlc.arg(user_id)::uuid, m.channel_id, m.id
FROM messages m
WHERE m.id = ANY(sqlc.arg(message_ids)::uuid[])
  AND m.channel_id = ANY(sqlc.arg(channel_ids)::uuid[])
  AND m.in_channel
  AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = sqlc.arg(user_id)::uuid AND tm.root_message_id = m.thread_root_id)
ORDER BY m.channel_id, m.id DESC
ON CONFLICT (user_id, channel_id) DO UPDATE
SET last_read_message_id = EXCLUDED.last_read_message_id, updated_at = now()
WHERE cr.last_read_message_id < EXCLUDED.last_read_message_id
RETURNING cr.channel_id, cr.last_read_message_id,
    COALESCE((SELECT before.last_read_message_id FROM channel_reads before
              WHERE before.user_id = cr.user_id AND before.channel_id = cr.channel_id),
             '00000000-0000-0000-0000-000000000000')::uuid AS previous_message_id;

-- AdvanceConversationThreadReads is AdvanceConversationReads for the
-- threads of the named conversations: each thread's marker moves to the
-- newest of message_ids among its replies whose item is on the thread's
-- card (any kind but dm: a dm item is the conversation's, as
-- ListActivityCards places it), leaving out a thread the person muted.
-- message_ids are the messages whose items the request read, so a reply
-- that arrived after it, or whose item came after the client's list,
-- stays unread. A marker never moves back, and only the
-- markers that moved come back, with their conversation.
-- name: AdvanceConversationThreadReads :many
WITH moved AS (
    INSERT INTO thread_reads AS tr (user_id, root_message_id, last_read_message_id)
    SELECT DISTINCT ON (m.thread_root_id) sqlc.arg(user_id)::uuid, m.thread_root_id, m.id
    FROM messages m
    WHERE m.id = ANY(sqlc.arg(message_ids)::uuid[])
      AND m.channel_id = ANY(sqlc.arg(channel_ids)::uuid[])
      AND m.thread_root_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM activity_items a WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.message_id = m.id AND a.kind <> 'dm')
      AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = sqlc.arg(user_id)::uuid AND tm.root_message_id = m.thread_root_id)
    ORDER BY m.thread_root_id, m.id DESC
    ON CONFLICT (user_id, root_message_id) DO UPDATE
    SET last_read_message_id = EXCLUDED.last_read_message_id, updated_at = now()
    WHERE tr.last_read_message_id < EXCLUDED.last_read_message_id
    RETURNING tr.root_message_id, tr.last_read_message_id
)
SELECT root.channel_id, moved.root_message_id, moved.last_read_message_id
FROM moved JOIN messages root ON root.id = moved.root_message_id
ORDER BY root.channel_id, moved.root_message_id;

-- ListThreadConversations is the direct messages, in id order, that the
-- named thread roots are in, among the person's own conversations they
-- have not muted: what a read of thread cards by key locks before it
-- moves those threads' markers (chat.MarkActivityRead).
-- name: ListThreadConversations :many
SELECT DISTINCT m.channel_id::uuid AS channel_id
FROM messages m
JOIN dm_members d ON d.channel_id = m.channel_id AND d.user_id = sqlc.arg(user_id)::uuid
WHERE m.id = ANY(sqlc.arg(root_ids)::uuid[])
  AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = d.user_id AND cm.channel_id = m.channel_id)
ORDER BY 1;

-- MarkActivityCardsRead reads every unread item on the named cards, as
-- ListActivityCards places them: a thread's by its root, in a space or
-- a direct message, a direct message's by its channel (its timeline's
-- items and its dm items, as ListActivityCards places them), and a person's mentions and replies in a channel
-- by the pair (mention_channel_ids and mention_actor_ids go together,
-- one of each per card). A card carries only its newest items, so this
-- is how a client reads the rest. With up_to_id it reads only the items
-- at or before it. It returns the items it read, each with its message,
-- for the thread markers chat.MarkActivityRead moves in a conversation.
-- name: MarkActivityCardsRead :many
UPDATE activity_items a SET read_at = now()
FROM messages m
WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
  AND m.id = a.message_id
  AND CASE WHEN m.thread_root_id IS NOT NULL AND a.kind <> 'dm' THEN m.thread_root_id = ANY(sqlc.arg(thread_root_ids)::uuid[])
           WHEN a.space_id IS NULL THEN a.channel_id = ANY(sqlc.arg(dm_channel_ids)::uuid[])
           ELSE (a.channel_id, a.actor_id) IN (SELECT unnest(sqlc.arg(mention_channel_ids)::uuid[]), unnest(sqlc.arg(mention_actor_ids)::uuid[]))
      END
  AND (sqlc.narg(up_to_id)::uuid IS NULL OR a.id <= sqlc.narg(up_to_id)::uuid)
RETURNING a.id, a.message_id::uuid AS message_id;
