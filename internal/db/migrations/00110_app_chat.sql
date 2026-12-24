-- +goose Up
-- App conversations use the ordinary channel log, reads, replies and
-- notifications. Link them from the live desktop only, never a checkpoint.
-- The suffix distinguishes these names from user-created text channels.
-- +goose StatementBegin
CREATE FUNCTION bind_app_chat(sid uuid, cid uuid, title text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    suffix integer := 1;
    label text;
BEGIN
    LOOP
        label := title || CASE WHEN suffix = 1 THEN ' (app)' ELSE ' (app ' || suffix || ')' END;
        BEGIN
            INSERT INTO channels (id, space_id, name, kind)
            VALUES (cid, sid, label, 4)
            ON CONFLICT (id) DO UPDATE SET name = excluded.name
            WHERE channels.space_id = sid AND channels.kind = 4;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Invalid app conversation';
            END IF;
            RETURN;
        EXCEPTION WHEN unique_violation THEN
            suffix := suffix + 1;
            IF suffix > 100 THEN RAISE; END IF;
        END;
    END LOOP;
END $$;
-- +goose StatementEnd

-- +goose StatementBegin
DO $$
DECLARE
    desk record;
    app jsonb;
    apps jsonb;
    cid uuid;
BEGIN
    FOR desk IN SELECT space_id, document FROM space_desktops LOOP
        apps := '[]'::jsonb;
        FOR app IN SELECT value FROM jsonb_array_elements(desk.document->'windows') LOOP
            cid := gen_random_uuid();
            PERFORM bind_app_chat(desk.space_id, cid, app->>'title');
            apps := apps || jsonb_set(app, '{chatId}', to_jsonb(cid));
        END LOOP;
        UPDATE space_desktops SET document = jsonb_set(document, '{windows}', apps)
        WHERE space_id = desk.space_id;
    END LOOP;
END $$;
-- +goose StatementEnd

-- A member-facing list of recent public changes, separate from messages,
-- state snapshots and private previews. No message contents or source code.
CREATE TABLE space_changes (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    app_id text NOT NULL DEFAULT '',
    actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
    summary text NOT NULL,
    note text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX space_changes_recent ON space_changes (space_id, id DESC);

-- +goose Down
DROP TABLE space_changes;
DROP FUNCTION bind_app_chat(uuid, uuid, text);
-- Keep conversations and their messages accessible on older servers.
UPDATE channels SET kind = 1 WHERE kind = 4;
