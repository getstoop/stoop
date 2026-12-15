-- +goose Up
-- Owned by the integrations module (incoming_webhooks), the auth module
-- (credentials, credential_bounds), the chat module (channel_members,
-- activity_items), the instance module (instance_settings) and the jobs
-- module (job_schedules, jobs).
--
-- Incoming webhooks are gone. Their table goes, and so does every hook
-- credential: the bots that held them stay active, as a bot left with no
-- credential always has. The channel bound was a hook's alone, so a
-- bound now always names a space, and the unique index that read either
-- column is rebuilt on that one.

-- A hook into a private channel put its bot in that channel, added by the
-- hook's creator. That membership goes with the hook, and with it the
-- bot's activity items there, as a removal from the channel takes them;
-- no system message records it. Matching the adder keeps a bot a person
-- added by hand, or one that made the channel, where it is. Accepted:
-- when the hook's creator also added that bot to that channel by name,
-- both paths wrote the same row, and that membership goes too.
DELETE FROM activity_items item
USING incoming_webhooks hook, channels channel, channel_members member
WHERE channel.id = hook.channel_id AND channel.private
  AND member.channel_id = hook.channel_id AND member.user_id = hook.bot_user_id
  AND member.added_by = hook.created_by
  AND item.user_id = hook.bot_user_id AND item.channel_id = hook.channel_id;
DELETE FROM channel_members member
USING incoming_webhooks hook, channels channel
WHERE channel.id = hook.channel_id AND channel.private
  AND member.channel_id = hook.channel_id AND member.user_id = hook.bot_user_id
  AND member.added_by = hook.created_by;

DROP TABLE incoming_webhooks;
DELETE FROM instance_settings WHERE key = 'webhooks_incoming';
DELETE FROM credentials WHERE kind = 'incoming_hook';
ALTER TABLE credentials DROP CONSTRAINT credentials_kind_check;
ALTER TABLE credentials ADD CONSTRAINT credentials_kind_check
    CHECK (kind IN ('session', 'personal_token', 'bot_token'));

-- Dropping channel_id drops the check and the unique index that name it.
ALTER TABLE credential_bounds DROP COLUMN channel_id;
ALTER TABLE credential_bounds ALTER COLUMN space_id SET NOT NULL;
CREATE UNIQUE INDEX credential_bounds_uniq ON credential_bounds (credential_id, space_id);

-- The integrations sweep no longer has hooks to sweep, and its kind says
-- so. Its schedule and every row of it, queued or finished, carry the
-- new name, so no schedule is left without a performer and its history
-- reads on.
UPDATE job_schedules SET kind = 'sweep_integrations' WHERE kind = 'sweep_hooks';
UPDATE jobs SET kind = 'sweep_integrations' WHERE kind = 'sweep_hooks';

-- Contract: every older binary's queries name incoming_webhooks and
-- credential_bounds.channel_id, so it must refuse to start.
UPDATE schema_floor SET min_migration = 97;

-- +goose Down
-- The hooks, their credentials and their bots' private channel
-- memberships can't come back.
UPDATE schema_floor SET min_migration = 96;
UPDATE jobs SET kind = 'sweep_hooks' WHERE kind = 'sweep_integrations';
UPDATE job_schedules SET kind = 'sweep_hooks' WHERE kind = 'sweep_integrations';
DROP INDEX credential_bounds_uniq;
ALTER TABLE credential_bounds ALTER COLUMN space_id DROP NOT NULL;
ALTER TABLE credential_bounds ADD COLUMN channel_id uuid REFERENCES channels (id) ON DELETE CASCADE;
ALTER TABLE credential_bounds ADD CONSTRAINT credential_bounds_check CHECK (num_nonnulls(space_id, channel_id) = 1);
CREATE UNIQUE INDEX credential_bounds_uniq
    ON credential_bounds (credential_id, coalesce(space_id, channel_id));
ALTER TABLE credentials DROP CONSTRAINT credentials_kind_check;
ALTER TABLE credentials ADD CONSTRAINT credentials_kind_check
    CHECK (kind IN ('session', 'personal_token', 'bot_token', 'incoming_hook'));
CREATE TABLE incoming_webhooks (
    id              uuid PRIMARY KEY,
    space_id        uuid NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
    channel_id      uuid NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    bot_user_id     uuid NOT NULL REFERENCES users (id),
    credential_id   uuid UNIQUE REFERENCES credentials (id) ON DELETE SET NULL,
    name            text NOT NULL,
    created_by      uuid NOT NULL REFERENCES users (id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    disabled_at     timestamptz,
    disabled_reason text NOT NULL DEFAULT ''
);
CREATE INDEX incoming_webhooks_space_idx ON incoming_webhooks (space_id);
