-- Users and the instance role. Owned by the auth module.
-- Only internal/auth may use these queries.

-- name: CreateUser :one
INSERT INTO users (id, username, display_name, password_hash, role, username_pending, is_owner, first_session_pending)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING *;

-- name: UsernameTaken :one
SELECT EXISTS(SELECT 1 FROM users WHERE username = $1);

-- SetUsername renames the handle (self-service). Usernames are freely
-- changeable — the id is the durable identity everywhere — unless an
-- admin froze the handle; it also settles the "derived from a login
-- provider" flag.
-- name: SetUsername :one
UPDATE users SET username = $2, username_pending = false
WHERE id = $1 AND NOT username_frozen
RETURNING *;

-- AdminSetUsername is the admin rename; it bypasses the freeze, so an
-- admin can fix an offensive handle and then lock it.
-- name: AdminSetUsername :one
UPDATE users SET username = $2, username_pending = false
WHERE id = $1
RETURNING *;

-- name: SetUsernameFrozen :one
UPDATE users SET username_frozen = $2 WHERE id = $1 RETURNING *;

-- DeleteUser undoes a registration whose invite turned out to be spent.
-- Only ever a brand-new row: nothing references it yet.
-- name: DeleteUser :exec
DELETE FROM users WHERE id = $1;

-- name: CountUsers :one
SELECT count(*) FROM users;

-- name: LockUserBootstrap :exec
SELECT pg_advisory_xact_lock(7001);

-- LockAdminRoster serialises anything that could remove an admin, so two
-- demotions can't both see "two admins left" and leave none.
-- name: LockAdminRoster :exec
SELECT pg_advisory_xact_lock(7002);

-- name: GetUserByUsername :one
SELECT * FROM users WHERE username = $1;

-- name: GetUserByID :one
SELECT * FROM users WHERE id = $1;

-- GetUsersByIDs is the lookup other modules read through ports. runs is
-- whether the account may act now (running_accounts).
-- name: GetUsersByIDs :many
SELECT id, username, display_name, role, kind, avatar_file_id, deleted_at, deactivated_at, is_owner, created_at,
       EXISTS (SELECT 1 FROM running_accounts running WHERE running.id = users.id)::boolean AS runs
FROM users WHERE id = ANY($1::uuid[]);

-- RunningAmong is which of these accounts may act now (running_accounts).
-- name: RunningAmong :many
SELECT id FROM running_accounts WHERE id = ANY(sqlc.arg(ids)::uuid[]);

-- GetUserProfile is one person's public face, for their profile card. Its
-- own query rather than GetUserByID because that one is SELECT * and would
-- put the password hash one line away from a response.
-- name: GetUserProfile :one
SELECT id, username, display_name, avatar_file_id, pronouns, bio, kind, dnd, dnd_until, deleted_at, created_at,
       time_zone, show_local_time, last_active_at, deactivated_at
FROM users WHERE id = $1;

-- UpdateUserProfile writes the fields a person (or an admin acting on
-- their account) may change; a null argument leaves that column alone.
-- name: UpdateUserProfile :one
UPDATE users SET
    display_name = coalesce(sqlc.narg('display_name')::text, display_name),
    pronouns     = coalesce(sqlc.narg('pronouns')::text,     pronouns),
    bio          = coalesce(sqlc.narg('bio')::text,          bio),
    show_local_time = coalesce(sqlc.narg('show_local_time')::boolean, show_local_time)
WHERE id = $1
RETURNING *;

-- SetTimeZone stores the zone a device reported. A report of the zone
-- already stored matches no row, so it writes nothing; nor does one that
-- lands after the account was deleted.
-- name: SetTimeZone :execrows
UPDATE users SET time_zone = $2
WHERE id = $1 AND time_zone <> $2 AND deleted_at IS NULL;

-- AcceptTerms records the terms version a person accepted. It only moves
-- forward: an older version than the one stored leaves it as it is.
-- name: AcceptTerms :one
UPDATE users SET accepted_terms_version = GREATEST(accepted_terms_version, $2)
WHERE id = $1
RETURNING accepted_terms_version;

-- SetDoNotDisturb turns do not disturb on, with an optional end, or off.
-- Turning it off passes a null end, which users_dnd_until_needs_dnd
-- requires.
-- name: SetDoNotDisturb :one
UPDATE users SET dnd = $2, dnd_until = sqlc.narg('dnd_until')
WHERE id = $1
RETURNING *;

-- GetDoNotDisturb is the stored state for the gateway's lookup; whether it
-- has ended is decided by the caller against the clock.
-- name: GetDoNotDisturb :one
SELECT dnd, dnd_until FROM users WHERE id = $1;

-- name: UpdateUserPasswordHash :exec
UPDATE users SET password_hash = $2 WHERE id = $1;

-- name: ListUsers :many
SELECT * FROM users ORDER BY created_at;

-- CountAdmins counts people: a bot admin can't be the one left to recover
-- the instance.
-- name: CountAdmins :one
SELECT count(*) FROM users WHERE role = 'admin' AND kind = 'person' AND deactivated_at IS NULL;

-- name: SetUserRole :one
UPDATE users SET role = $2 WHERE id = $1 RETURNING *;

-- DeleteAccount is what a person's own deletion leaves: the row, its id
-- and username, and nothing that was theirs to show. The password goes
-- too; there is no signing in to a deleted account.
-- name: DeleteAccount :one
UPDATE users
SET deleted_at = now(),
    deactivated_at = COALESCE(deactivated_at, now()),
    display_name = username,
    avatar_file_id = NULL,
    pronouns = '',
    bio = '',
    dnd = false,
    dnd_until = NULL,
    time_zone = '',
    last_active_at = NULL,
    password_hash = NULL
WHERE id = $1 AND deleted_at IS NULL
RETURNING *;

-- ListActiveAdmins is who runs the server: the people CountAdmins counts,
-- the owner first, then by display name.
-- name: ListActiveAdmins :many
SELECT id, username, display_name, avatar_file_id, is_owner FROM users
WHERE role = 'admin' AND kind = 'person' AND deactivated_at IS NULL
ORDER BY is_owner DESC, lower(display_name), username;

-- ListActivePersonIDs is everyone who may sign in: the people an event
-- about the whole server goes to, each on their own topic.
-- name: ListActivePersonIDs :many
SELECT id FROM users WHERE kind = 'person' AND deactivated_at IS NULL;

-- OldestOtherAdmin is the instance admin who has served longest, apart
-- from one person: where a deleted owner's space goes when no space admin
-- can take it.
-- name: OldestOtherAdmin :one
SELECT id FROM users
WHERE role = 'admin' AND kind = 'person' AND deactivated_at IS NULL AND id <> $1
ORDER BY created_at LIMIT 1;

-- EnsureUserDeactivated deactivates an account that is not deactivated
-- yet, and keeps the time of one that is.
-- name: EnsureUserDeactivated :one
UPDATE users SET deactivated_at = COALESCE(deactivated_at, now())
WHERE id = $1
RETURNING *;

-- ReactivatePerson clears a person's deactivation. Never a bot's: a
-- bot deactivated since the caller read it stays deactivated.
-- name: ReactivatePerson :one
UPDATE users SET deactivated_at = NULL
WHERE id = $1 AND kind = 'person'
RETURNING *;

-- DeactivateUser deactivates an account as of now. Reactivation is
-- ReactivatePerson.
-- name: DeactivateUser :one
UPDATE users SET deactivated_at = now()
WHERE id = $1
RETURNING *;

-- ClearOwner and SetOwner hand ownership on, in that order inside one
-- transaction: the unique index allows no moment with two owners.
-- name: ClearOwner :exec
UPDATE users SET is_owner = false WHERE is_owner;

-- name: SetOwner :one
UPDATE users SET is_owner = true WHERE id = $1 RETURNING *;

-- The avatar pointer is replaced in a transaction: lock the row and read
-- the current file id, then update, so the caller can delete the old blob
-- without racing another upload.
-- name: GetUserAvatarForUpdate :one
SELECT avatar_file_id FROM users WHERE id = $1 FOR UPDATE;

-- name: SetUserAvatar :exec
UPDATE users SET avatar_file_id = sqlc.narg('avatar_file_id') WHERE id = $1;

-- ReferencedAvatarFileIDs: which of these files are someone's current
-- avatar. For the files module's sweep, through its port.
-- name: ReferencedAvatarFileIDs :many
SELECT avatar_file_id::uuid AS id FROM users WHERE avatar_file_id = ANY(sqlc.arg(ids)::uuid[]);
