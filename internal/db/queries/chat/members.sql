-- Space membership and roles. Owned by the chat module.
-- Only internal/chat may use these queries.

-- A membership row carries its account's kind (user_kind), which ties the
-- bot role to bots. An account that does not exist reads as a person, so
-- the insert still fails on the foreign key to users. joined_at is the
-- row's generation: a bot token's bound points at (space_id, user_id,
-- joined_at), so it is set here once and never updated or reused, and a
-- membership that ends takes its tokens with it.
-- name: CreateSpaceMember :exec
INSERT INTO space_members (space_id, user_id, role, user_kind)
VALUES ($1, $2, $3, COALESCE((SELECT u.kind FROM users u WHERE u.id = $2), 'person'))
ON CONFLICT DO NOTHING;

-- JoinSpaceMember is CreateSpaceMember for a join through an invite,
-- which needs to know whether the row was its to make: 0 rows means the
-- person was already in, and the join backs out. joined_at as above.
-- name: JoinSpaceMember :execrows
INSERT INTO space_members (space_id, user_id, role, user_kind)
VALUES ($1, $2, $3, COALESCE((SELECT u.kind FROM users u WHERE u.id = $2), 'person'))
ON CONFLICT DO NOTHING;

-- name: IsSpaceMember :one
SELECT EXISTS (
    SELECT 1 FROM space_members WHERE space_id = $1 AND user_id = $2
) AS is_member;

-- IsChannelMember: whether the person may read the channel.
-- name: IsChannelMember :one
SELECT EXISTS (
    SELECT 1 FROM channel_readers cr
    WHERE cr.channel_id = sqlc.arg(channel_id)::uuid AND cr.user_id = sqlc.arg(user_id)::uuid
) AS is_member;

-- ChannelMembersAmong is which of these people can still read the
-- channel.
-- name: ChannelMembersAmong :many
SELECT u.id::uuid FROM unnest(sqlc.arg(user_ids)::uuid[]) AS u(id)
WHERE EXISTS (SELECT 1 FROM channel_readers cr
              WHERE cr.channel_id = sqlc.arg(channel_id)::uuid AND cr.user_id = u.id);

-- ListSpaceIDsByUser is in the order the person joined, so an account
-- deletion leaves its spaces in a known order.
-- name: ListSpaceIDsByUser :many
SELECT space_id FROM space_members WHERE user_id = $1 ORDER BY joined_at, space_id;

-- name: GetSpaceMemberRole :one
SELECT role FROM space_members WHERE space_id = $1 AND user_id = $2;

-- ListAllSpaceMemberIDs is every membership on the server, for the
-- server admin's member counts.
-- name: ListAllSpaceMemberIDs :many
SELECT space_id, user_id FROM space_members;

-- ListSpaceMemberIDs is a space's members, for its invite preview's count.
-- name: ListSpaceMemberIDs :many
SELECT user_id FROM space_members WHERE space_id = $1;

-- ListSpaceMembers is the owner, the admins, the members, then the bots.
-- name: ListSpaceMembers :many
SELECT * FROM space_members
WHERE space_id = $1
ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, joined_at;

-- name: SetSpaceMemberRole :execrows
UPDATE space_members SET role = $3 WHERE space_id = $1 AND user_id = $2;

-- name: DeleteSpaceMember :execrows
DELETE FROM space_members WHERE space_id = $1 AND user_id = $2;

-- LockSpaceMember holds a membership row until the transaction ends. A
-- removal from the space takes it first: adding the person to a private
-- channel checks the row (a foreign key), so it waits until the removal
-- has finished and then fails, or finishes first and is listed.
-- name: LockSpaceMember :one
SELECT user_id FROM space_members WHERE space_id = $1 AND user_id = $2 FOR UPDATE;

-- ListPrivateChannelsOfMember is the space's private channels someone is
-- in, in id order: the order a removal from the space locks them in. It
-- is read before the membership goes, since deleting it cascades to
-- their place in each private channel.
-- name: ListPrivateChannelsOfMember :many
SELECT c.* FROM channels c
JOIN channel_readers cr ON cr.channel_id = c.id
WHERE cr.user_id = sqlc.arg(user_id) AND c.space_id = sqlc.arg(space_id)::uuid AND c.private
ORDER BY c.id;

-- name: GetSpaceMember :one
SELECT * FROM space_members WHERE space_id = $1 AND user_id = $2;

-- LongestServingAdmin is who takes a space when its owner's account is
-- deleted: the admin who joined first. Never a bot: its role is bot.
-- name: LongestServingAdmin :one
SELECT user_id FROM space_members
WHERE space_id = $1 AND role = 'admin'
ORDER BY joined_at LIMIT 1;

-- name: ListOwnedSpaceIDs :many
SELECT id FROM spaces WHERE owner_id = $1;

-- AdminOfAnySpace: whether the person owns or administers at least one
-- space. Never a bot: its role is bot.
-- name: AdminOfAnySpace :one
SELECT EXISTS (
    SELECT 1 FROM space_members WHERE user_id = $1 AND role IN ('owner', 'admin')
) AS is_admin;
