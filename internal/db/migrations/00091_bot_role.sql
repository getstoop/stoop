-- +goose Up
-- Owned by the chat module. The Bot role: a fourth space role that every
-- bot holds and nobody else can (docs/architecture/permissions.md → The
-- Bot role). The row carries its account's kind so the database ties the
-- two together without a trigger, as group_members ties a group to its
-- space (00066): a foreign key on the pair, and a check on the row.
--
-- Contract: an older binary would start against this schema and misread
-- it. It ranks a role it does not know below member, and its membership
-- inserts name no kind. So the floor goes to this migration's own number,
-- as 00063 did.
ALTER TABLE users ADD CONSTRAINT users_id_kind_key UNIQUE (id, kind);

ALTER TABLE space_members ADD COLUMN user_kind text;
UPDATE space_members m SET user_kind = u.kind FROM users u WHERE u.id = m.user_id;

-- Every bot's membership becomes bot, a deactivated bot's included.
ALTER TABLE space_members DROP CONSTRAINT space_members_role_valid;
UPDATE space_members SET role = 'bot' WHERE user_kind = 'bot';

-- A bot never owns a space. One that did hands it to the server's owner,
-- or to the longest-standing active server admin on a server with no
-- owner, who joins the space when not already in it. With neither, the
-- migration stops: nobody is left to hold the space.
-- +goose StatementBegin
DO $$
DECLARE
    heir uuid;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM spaces s JOIN users u ON u.id = s.owner_id WHERE u.kind = 'bot') THEN
        RETURN;
    END IF;
    SELECT id INTO heir FROM users WHERE is_owner;
    IF heir IS NULL THEN
        SELECT id INTO heir FROM users
        WHERE role = 'admin' AND kind = 'person' AND deactivated_at IS NULL
        ORDER BY created_at, id
        LIMIT 1;
    END IF;
    IF heir IS NULL THEN
        RAISE EXCEPTION 'a bot owns a space and the server has no owner and no active admin to take it';
    END IF;
    INSERT INTO space_members (space_id, user_id, role, user_kind)
    SELECT s.id, heir, 'owner', 'person'
    FROM spaces s JOIN users u ON u.id = s.owner_id
    WHERE u.kind = 'bot'
    ON CONFLICT (space_id, user_id) DO UPDATE SET role = 'owner';
    UPDATE spaces s SET owner_id = heir
    FROM users u
    WHERE u.id = s.owner_id AND u.kind = 'bot';
END
$$;
-- +goose StatementEnd

ALTER TABLE space_members
    ALTER COLUMN user_kind SET NOT NULL,
    ADD CONSTRAINT space_members_role_valid CHECK (role IN ('owner', 'admin', 'member', 'bot')),
    ADD CONSTRAINT space_members_bot_role CHECK ((role = 'bot') = (user_kind = 'bot')),
    ADD CONSTRAINT space_members_user_kind_fkey
        FOREIGN KEY (user_id, user_kind) REFERENCES users (id, kind) ON DELETE CASCADE;

-- A bot moderates nothing, so the report items one held as an admin go.
DELETE FROM activity_items a USING users u
WHERE u.id = a.user_id AND u.kind = 'bot' AND a.report_id IS NOT NULL;

UPDATE schema_floor SET min_migration = 91;

-- +goose Down
-- A bot comes back as a member, whatever it was, and a space a bot
-- owned stays with the person it went to.
UPDATE schema_floor SET min_migration = 70;
ALTER TABLE space_members
    DROP CONSTRAINT space_members_user_kind_fkey,
    DROP CONSTRAINT space_members_bot_role,
    DROP CONSTRAINT space_members_role_valid;
UPDATE space_members SET role = 'member' WHERE role = 'bot';
ALTER TABLE space_members
    DROP COLUMN user_kind,
    ADD CONSTRAINT space_members_role_valid CHECK (role IN ('owner', 'admin', 'member'));
ALTER TABLE users DROP CONSTRAINT users_id_kind_key;
