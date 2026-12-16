-- Activity cards: a person's activity items grouped by place when the
-- list is read. Owned by the chat module.
-- Only internal/chat may use these queries.

-- ListActivityCards is one tab of the Activity sidebar: the person's
-- items, each with the card it belongs to. Go folds the rows into cards
-- (chat.ListActivityCards); they come card by card, unread cards first,
-- the newest card first in each half, and newest first inside a card.
--
-- An item's card is its place. In a direct message (no space) it is the
-- conversation, a mention or a thread reply there included. Else, when
-- its message is in a thread, the thread, whatever the item's kind. Else
-- the channel and the person who wrote, with unread and read items apart.
-- card_ref is what tells one card from another in a channel: the channel
-- itself for a direct message, the thread's root, or the actor. The
-- Threads tab holds the thread cards, For you the other two kinds.
--
-- Unread items are read from activity_items_user_unread_idx and read ones
-- no older than since (a UUIDv7 bound, so by creation time) from
-- activity_items_user_recent_idx. A report or person report has no
-- message, so the join to messages leaves it out. Left out too: an item
-- from a channel the person can no longer read, as ListActivity leaves
-- it, and one from a channel, space or thread they muted.
--
-- A card carries its newest item_limit items: unread ones while it holds
-- any, else read ones. Its first row is the card's line, and the cards
-- are ordered by it. item_count and new_count count the whole card,
-- at_you says it holds an unread mention or reply, and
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
        CASE WHEN a.space_id IS NULL THEN 'dm' WHEN m.thread_root_id IS NOT NULL THEN 'thread' ELSE 'mentions' END AS card_kind,
        CASE WHEN a.space_id IS NULL THEN a.channel_id ELSE COALESCE(m.thread_root_id, a.actor_id) END AS card_ref,
        (a.space_id IS NOT NULL AND m.thread_root_id IS NULL AND a.read_at IS NULL) AS card_split
    FROM picked a
    JOIN messages m ON m.id = a.message_id
    WHERE (a.space_id IS NOT NULL AND m.thread_root_id IS NOT NULL) = sqlc.arg(threads)::bool
      AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = sqlc.arg(user_id)::uuid)
      AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = sqlc.arg(user_id)::uuid AND cm.channel_id = a.channel_id)
      AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = sqlc.arg(user_id)::uuid AND sm.space_id = a.space_id)
      AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = sqlc.arg(user_id)::uuid AND tm.root_message_id = m.thread_root_id)
), placed AS (
    SELECT item.*,
        count(*) OVER card AS item_count,
        count(*) FILTER (WHERE item.read_at IS NULL) OVER card AS new_count,
        bool_or(item.read_at IS NULL AND item.kind IN ('mention', 'reply')) OVER card AS at_you,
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
-- holds an unread mention of the person or reply to them, which is what
-- sets its card's at_you. Each is its own check, which stops at the
-- first item it finds.
-- name: ActivityAlerts :one
SELECT
    EXISTS (
        SELECT 1 FROM activity_items a JOIN messages m ON m.id = a.message_id
        WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
          AND (a.space_id IS NULL OR m.thread_root_id IS NULL)
          AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = a.user_id)
          AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
          AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = a.user_id AND sm.space_id = a.space_id)
          AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)
    )::bool AS for_you,
    EXISTS (
        SELECT 1 FROM activity_items a JOIN messages m ON m.id = a.message_id
        WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
          AND a.space_id IS NOT NULL AND m.thread_root_id IS NOT NULL AND a.kind IN ('mention', 'reply')
          AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = a.user_id)
          AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
          AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = a.user_id AND sm.space_id = a.space_id)
          AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)
    )::bool AS threads_alert,
    EXISTS (
        SELECT 1 FROM activity_items a JOIN messages m ON m.id = a.message_id
        WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
          AND a.space_id IS NOT NULL AND m.thread_root_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM channel_readers cr WHERE cr.channel_id = a.channel_id AND cr.user_id = a.user_id)
          AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
          AND NOT EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = a.user_id AND sm.space_id = a.space_id)
          AND NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)
    )::bool AS threads_unread;

-- MarkActivityTabRead is Mark all read for one tab: the unread items
-- whose card is a thread's (threads), or a direct message's or a
-- channel's (not threads). On For you, direct_messages narrows it to one
-- section: true reads the direct messages' items alone, false the
-- channels' mentions and replies alone, and NULL both. A report has no
-- message and is left alone. Items from a muted place are read with the
-- rest: nothing lists them.
-- name: MarkActivityTabRead :exec
UPDATE activity_items a SET read_at = now()
FROM messages m
WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
  AND m.id = a.message_id
  AND (a.space_id IS NOT NULL AND m.thread_root_id IS NOT NULL) = sqlc.arg(threads)::bool
  AND (sqlc.narg(direct_messages)::bool IS NULL OR (a.space_id IS NULL) = sqlc.narg(direct_messages)::bool);

-- MarkActivityCardsRead reads every unread item on the named cards, as
-- ListActivityCards places them: a direct message's by its channel, a
-- thread's by its root, and a person's mentions and replies in a channel
-- by the pair (mention_channel_ids and mention_actor_ids go together,
-- one of each per card). A card carries only its newest items, so this
-- is how a client reads the rest. It returns the items it read.
-- name: MarkActivityCardsRead :many
UPDATE activity_items a SET read_at = now()
FROM messages m
WHERE a.user_id = sqlc.arg(user_id)::uuid AND a.read_at IS NULL
  AND m.id = a.message_id
  AND CASE WHEN a.space_id IS NULL THEN a.channel_id = ANY(sqlc.arg(dm_channel_ids)::uuid[])
           WHEN m.thread_root_id IS NOT NULL THEN m.thread_root_id = ANY(sqlc.arg(thread_root_ids)::uuid[])
           ELSE (a.channel_id, a.actor_id) IN (SELECT unnest(sqlc.arg(mention_channel_ids)::uuid[]), unnest(sqlc.arg(mention_actor_ids)::uuid[]))
      END
RETURNING a.id;
