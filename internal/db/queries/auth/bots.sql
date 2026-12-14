-- Bots and the credentials they hold. Owned by the auth module.
-- Only internal/auth may use these queries.

-- CreateBot inserts only while the creator is an active server admin;
-- otherwise no row. The caller holds the roster lock, so a demotion
-- cannot pass between this test and the insert.
-- name: CreateBot :one
INSERT INTO users (id, username, display_name, password_hash, role, kind, created_by)
SELECT sqlc.arg(id)::uuid, sqlc.arg(username)::text, sqlc.arg(display_name)::text, NULL, 'member', 'bot', creator.id
FROM users creator
WHERE creator.id = sqlc.arg(created_by)::uuid
  AND creator.kind = 'person' AND creator.role = 'admin' AND creator.deactivated_at IS NULL
RETURNING *;

-- name: ListBots :many
SELECT * FROM users WHERE kind = 'bot' ORDER BY created_at, id;

-- RetireBotsCreatedBy deactivates every bot the person made that is not
-- deactivated yet: their deletion or demotion, in its transaction.
-- name: RetireBotsCreatedBy :many
UPDATE users SET deactivated_at = now()
WHERE created_by = $1 AND kind = 'bot' AND deactivated_at IS NULL
RETURNING id;

-- DeleteCredentialsOfHolders revokes everything the given accounts hold.
-- name: DeleteCredentialsOfHolders :many
DELETE FROM credentials WHERE holder_id = ANY(sqlc.arg(holder_ids)::uuid[])
RETURNING id, holder_id;

-- ListActiveBotIDsCreatedBy is the person's bots that are not
-- deactivated, to put out of voice when the person is deactivated.
-- name: ListActiveBotIDsCreatedBy :many
SELECT id FROM users WHERE created_by = $1 AND kind = 'bot' AND deactivated_at IS NULL;

-- CreateBotCredential mints a bot token or hook token; the holder must be
-- a bot that is not deactivated, or no row is inserted. The share lock
-- on the bot's row orders it against a deactivation: one in flight is
-- waited for and then seen, and one that follows finds the credential
-- to revoke.
-- name: CreateBotCredential :one
INSERT INTO credentials (id, holder_id, kind, token_hash, name, grants, created_by, hint)
SELECT sqlc.arg(id)::uuid, u.id, sqlc.arg(kind)::text, sqlc.arg(token_hash)::bytea,
       sqlc.arg(name)::text, sqlc.arg(grants)::text[],
       sqlc.narg(created_by)::uuid, sqlc.arg(hint)::text
FROM users u
WHERE u.id = sqlc.arg(holder_id)::uuid AND u.kind = 'bot' AND u.deactivated_at IS NULL
FOR SHARE OF u
RETURNING *;

-- name: AddCredentialChannelBound :exec
INSERT INTO credential_bounds (credential_id, channel_id)
VALUES (sqlc.arg(credential_id)::uuid, sqlc.arg(channel_id)::uuid);

-- AddCredentialSpaceBound binds a bot token to its one space and to the
-- membership it was minted under, which must still exist: the foreign
-- key onto space_members refuses it otherwise, and removes the bound
-- when that membership ends.
-- name: AddCredentialSpaceBound :exec
INSERT INTO credential_bounds (credential_id, space_id, member_id, member_since)
VALUES (sqlc.arg(credential_id)::uuid, sqlc.arg(space_id)::uuid,
        sqlc.arg(member_id)::uuid, sqlc.arg(member_since)::timestamptz);

-- ChangeBotCredentialGrants takes removes out of a credential's grant and
-- adds adds, keeping the order of what stays, in one statement so two
-- changes at once each keep the other's.
-- name: ChangeBotCredentialGrants :execrows
UPDATE credentials
SET grants = array_cat(
    ARRAY(SELECT kept.grant_name FROM unnest(grants) WITH ORDINALITY AS kept(grant_name, position)
          WHERE NOT kept.grant_name = ANY(sqlc.arg(removes)::text[])
            AND NOT kept.grant_name = ANY(sqlc.arg(adds)::text[])
          ORDER BY kept.position),
    sqlc.arg(adds)::text[])
WHERE id = sqlc.arg(id) AND kind IN ('bot_token', 'incoming_hook');

-- ListBotCredentials is every token and hook credential, for the given
-- holders or, with an empty list, for every bot.
-- name: ListBotCredentials :many
SELECT c.id, c.holder_id, c.kind, c.name, c.grants, c.created_at, c.last_used_at, c.hint, c.created_by,
       coalesce(array_agg(b.space_id) FILTER (WHERE b.space_id IS NOT NULL AND b.member_id = c.holder_id), '{}')::uuid[] AS bound_spaces,
       coalesce(array_agg(b.channel_id) FILTER (WHERE b.channel_id IS NOT NULL), '{}')::uuid[] AS bound_channels
FROM credentials c
LEFT JOIN credential_bounds b ON b.credential_id = c.id
WHERE c.kind IN ('bot_token', 'incoming_hook')
  AND (cardinality(sqlc.arg(holder_ids)::uuid[]) = 0 OR c.holder_id = ANY(sqlc.arg(holder_ids)::uuid[]))
GROUP BY c.id
ORDER BY c.created_at, c.id;

-- name: GetBotCredentials :many
SELECT c.id, c.holder_id, c.kind, c.name, c.grants, c.created_at, c.last_used_at, c.hint, c.created_by,
       coalesce(array_agg(b.space_id) FILTER (WHERE b.space_id IS NOT NULL AND b.member_id = c.holder_id), '{}')::uuid[] AS bound_spaces,
       coalesce(array_agg(b.channel_id) FILTER (WHERE b.channel_id IS NOT NULL), '{}')::uuid[] AS bound_channels
FROM credentials c
LEFT JOIN credential_bounds b ON b.credential_id = c.id
WHERE c.kind IN ('bot_token', 'incoming_hook') AND c.id = ANY(sqlc.arg(ids)::uuid[])
GROUP BY c.id;

-- GetRunningBotToken is a bot token, its grant and the space its bound
-- still names, while its holder runs (running_accounts). Another
-- module's due row runs it in its own transaction, under its lock.
-- name: GetRunningBotToken :one
SELECT c.id, c.holder_id, c.grants,
       coalesce(array_agg(b.space_id) FILTER (WHERE b.space_id IS NOT NULL AND b.member_id = c.holder_id), '{}')::uuid[] AS bound_spaces
FROM credentials c
JOIN running_accounts running ON running.id = c.holder_id
LEFT JOIN credential_bounds b ON b.credential_id = c.id
WHERE c.id = sqlc.arg(id) AND c.kind = 'bot_token'
GROUP BY c.id;

-- DeleteBotCredential also returns a bot token's space, read before its
-- bound cascades away, so the bot can be put out of voice there.
-- name: DeleteBotCredential :many
DELETE FROM credentials
WHERE id = $1 AND kind IN ('bot_token', 'incoming_hook')
RETURNING id, holder_id, kind,
  (SELECT b.space_id FROM credential_bounds b
   WHERE b.credential_id = credentials.id AND b.space_id IS NOT NULL LIMIT 1) AS space_id;

-- DeleteDeadBotTokens deletes a bot's tokens, or with a null holder_id
-- every bot's, that no longer name their bot's membership of any space:
-- the membership they were minted under ended and took the bound with
-- it. A token bound to a membership the bot holds now is never touched,
-- however late this runs, and a mint's credential and bound are written
-- together, so it never sees one half made.
-- name: DeleteDeadBotTokens :many
DELETE FROM credentials c
WHERE (sqlc.narg(holder_id)::uuid IS NULL OR c.holder_id = sqlc.narg(holder_id)::uuid)
  AND c.kind = 'bot_token'
  AND NOT EXISTS (
    SELECT 1 FROM credential_bounds b
    WHERE b.credential_id = c.id AND b.space_id IS NOT NULL AND b.member_id = c.holder_id
  )
RETURNING c.id, c.holder_id;
