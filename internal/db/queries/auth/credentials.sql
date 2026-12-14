-- Credentials. Owned by the auth module.
-- Only internal/auth may use these queries.
--
-- Every revocation returns what it removed, so auth can tell the gateway
-- to close the sockets opened with it.

-- CreateSession mints a session for a person. A bot never gets one: the
-- insert finds no holder and returns no row.
--
-- The first account's first session takes the holder's
-- first_session_pending mark and is stamped with first_recent_until; no
-- other session is stamped. The mark is taken under the row's lock, so of
-- two sign-ins at once only one gets the stamp. An account made before
-- first_account_after gives up its mark for nothing: a first sign-in that
-- comes long after the account is not first-run setup.
-- name: CreateSession :one
WITH first AS (
  UPDATE users SET first_session_pending = false
  WHERE users.id = sqlc.arg(holder_id)::uuid AND first_session_pending AND kind = 'person'
  RETURNING created_at
)
INSERT INTO credentials (id, holder_id, kind, token_hash, expires_at, user_agent, recent_until)
SELECT sqlc.arg(id)::uuid, u.id, 'session', sqlc.arg(token_hash)::bytea, sqlc.arg(expires_at)::timestamptz,
       sqlc.arg(user_agent)::text,
       CASE WHEN EXISTS (SELECT 1 FROM first WHERE first.created_at > sqlc.arg(first_account_after)::timestamptz) THEN sqlc.arg(first_recent_until)::timestamptz END
FROM users u
WHERE u.id = sqlc.arg(holder_id)::uuid AND u.kind = 'person'
RETURNING id;

-- GetCredentialByTokenHash is the whole of verification: the credential,
-- its holder's role and kind, whether they have a confirmed email
-- address, and its bounds. A space bound counts only while it names the
-- holder's own membership of that space (member_id); the foreign key
-- holds it to a membership that still exists. Only an account that runs
-- has one: not deactivated, and for a bot neither is its creator
-- (running_accounts).
-- name: GetCredentialByTokenHash :one
SELECT c.id, c.holder_id, c.kind, c.grants, c.bounded, c.last_used_at,
       u.role AS holder_role, u.kind AS holder_kind,
       (u.email IS NOT NULL)::boolean AS holder_has_email,
       coalesce(array_agg(b.space_id) FILTER (WHERE b.space_id IS NOT NULL AND b.member_id = c.holder_id), '{}')::uuid[] AS bound_spaces,
       coalesce(array_agg(b.channel_id) FILTER (WHERE b.channel_id IS NOT NULL), '{}')::uuid[] AS bound_channels
FROM credentials c
JOIN users u ON u.id = c.holder_id
JOIN running_accounts running ON running.id = c.holder_id
LEFT JOIN credential_bounds b ON b.credential_id = c.id
WHERE c.token_hash = $1
  AND (c.expires_at IS NULL OR c.expires_at > now())
GROUP BY c.id, u.role, u.kind, u.email;

-- name: DeleteCredential :many
DELETE FROM credentials WHERE credentials.id = $1
RETURNING id, holder_id;

-- DeleteOtherSessions signs a person out everywhere except the calling
-- session (used after a password change).
-- name: DeleteOtherSessions :many
DELETE FROM credentials
WHERE holder_id = sqlc.arg(holder_id) AND kind = 'session' AND credentials.id <> sqlc.arg(id)
RETURNING id, holder_id;

-- DeleteUserSessions signs a person out everywhere (used after a password
-- reset).
-- name: DeleteUserSessions :many
DELETE FROM credentials WHERE holder_id = $1 AND kind = 'session'
RETURNING id, holder_id;

-- ListSessions is one person's live sessions, most recently used first.
-- name: ListSessions :many
SELECT id, created_at, last_used_at, expires_at, user_agent, recent_until
FROM credentials
WHERE holder_id = $1 AND kind = 'session' AND expires_at > now()
ORDER BY coalesce(last_used_at, created_at) DESC;

-- DeleteUserCredentials revokes everything an account holds, on
-- deactivation and on an admin password reset.
-- name: DeleteUserCredentials :many
DELETE FROM credentials WHERE holder_id = $1
RETURNING id, holder_id;

-- TouchCredential records a token's use. The caller throttles it.
-- name: TouchCredential :exec
UPDATE credentials SET last_used_at = now() WHERE id = $1;

-- CreatePersonalToken inserts only while the session making it still
-- exists, holding it against deletion meanwhile: a token can't be slipped
-- in past a SignOutEverywhere that ends that session (no row, then).
-- name: CreatePersonalToken :one
INSERT INTO credentials (id, holder_id, kind, token_hash, name, grants, bounded, created_by, expires_at, hint)
SELECT sqlc.arg(id)::uuid, sqlc.arg(holder_id)::uuid, 'personal_token', sqlc.arg(token_hash)::bytea,
       sqlc.arg(name)::text, sqlc.arg(grants)::text[], sqlc.arg(bounded)::boolean, sqlc.arg(holder_id)::uuid,
       sqlc.narg(expires_at)::timestamptz, sqlc.arg(hint)::text
WHERE EXISTS (
  SELECT 1 FROM credentials s
  WHERE s.id = sqlc.arg(session_id)::uuid AND s.kind = 'session'
  FOR SHARE
)
RETURNING *;

-- ListPersonalTokens is one account's tokens, expired ones included.
-- name: ListPersonalTokens :many
SELECT c.id, c.name, c.grants, c.bounded, c.created_at, c.last_used_at, c.expires_at, c.hint,
       coalesce(array_agg(b.space_id) FILTER (WHERE b.space_id IS NOT NULL AND b.member_id = c.holder_id), '{}')::uuid[] AS bound_spaces
FROM credentials c
LEFT JOIN credential_bounds b ON b.credential_id = c.id
WHERE c.holder_id = $1 AND c.kind = 'personal_token'
GROUP BY c.id
ORDER BY c.created_at DESC;

-- name: DeletePersonalToken :many
DELETE FROM credentials
WHERE id = sqlc.arg(id)::uuid AND holder_id = sqlc.arg(holder_id)::uuid AND kind = 'personal_token'
RETURNING id, holder_id;

-- name: DeleteUserPersonalTokens :many
DELETE FROM credentials WHERE holder_id = $1 AND kind = 'personal_token'
RETURNING id, holder_id;

-- name: CountPersonalTokensByHolder :many
SELECT holder_id, count(*) AS n FROM credentials WHERE kind = 'personal_token' GROUP BY holder_id;

-- SweepCredentials deletes sessions once they expire, and other credentials
-- once they expired before expired_before, so a list can still explain a
-- recently expired token.
-- name: SweepCredentials :many
DELETE FROM credentials
WHERE (kind = 'session' AND expires_at <= now())
   OR (kind <> 'session' AND expires_at <= sqlc.arg(expired_before)::timestamptz)
RETURNING id, holder_id;

-- GetCredentialSignIn is what the recent sign-in rule reads: when the
-- credential was made, and until when it counts as recent regardless
-- (set on one session only, see CreateSession).
-- name: GetCredentialSignIn :one
SELECT created_at, recent_until FROM credentials WHERE id = $1;

-- ListLiveSessions is which of these ids are sessions that would verify
-- now, for push: not expired, and held by an account that is not
-- deactivated (deletion deactivates too), the conditions
-- GetCredentialByTokenHash applies. A subscription outlives its session
-- only until the sweep, and a deactivated account's sessions only until
-- revokeAll; nothing is sent to either meanwhile.
-- name: ListLiveSessions :many
SELECT c.id FROM credentials c
JOIN users u ON u.id = c.holder_id
WHERE c.id = ANY(sqlc.arg(ids)::uuid[]) AND c.kind = 'session'
  AND (c.expires_at IS NULL OR c.expires_at > now())
  AND u.deactivated_at IS NULL;
