-- The people in a private channel. Owned by the chat module.
-- Only internal/chat may use these queries.

-- name: IsPrivateChannelMember :one
SELECT EXISTS (
    SELECT 1 FROM channel_members WHERE channel_id = $1 AND user_id = $2
) AS is_member;

-- name: ListPrivateChannelMemberIDs :many
SELECT user_id FROM channel_members WHERE channel_id = $1 ORDER BY added_at, user_id;

-- AddPrivateChannelMember reports 0 rows for someone already in.
-- name: AddPrivateChannelMember :execrows
INSERT INTO channel_members (channel_id, space_id, user_id, added_by)
VALUES (sqlc.arg(channel_id), sqlc.arg(space_id)::uuid, sqlc.arg(user_id), sqlc.narg(added_by))
ON CONFLICT DO NOTHING;

-- name: RemovePrivateChannelMember :execrows
DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2;

-- ListAllChannelsBySpace is every channel in the space for Space
-- settings, and whether the caller is in it. How many people a private
-- one holds is counted from ListPrivateChannelMembersInSpace.
-- name: ListAllChannelsBySpace :many
SELECT sqlc.embed(c),
    (NOT c.private OR EXISTS (SELECT 1 FROM channel_members pm
                              WHERE pm.channel_id = c.id AND pm.user_id = sqlc.arg(user_id)))::bool AS joined
FROM channels c
WHERE c.space_id = sqlc.arg(space_id)::uuid
ORDER BY c.position, c.created_at;

-- ListPrivateChannelMembersInSpace is who is in each private channel of
-- the space, for Space settings' counts.
-- name: ListPrivateChannelMembersInSpace :many
SELECT channel_id, user_id FROM channel_members WHERE space_id = $1;
