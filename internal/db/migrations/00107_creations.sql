-- +goose Up
-- Owned by chat. A creation is an attachment to a regular channel post.
-- Older clients see the caption alone. No state is copied to messages.
CREATE TABLE message_creations (
    message_id uuid PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    draft_id uuid UNIQUE NOT NULL,
    revision integer NOT NULL DEFAULT 1,
    version integer NOT NULL DEFAULT 1,
    state jsonb NOT NULL
);
CREATE TABLE creation_versions (
    message_id uuid NOT NULL REFERENCES message_creations(message_id) ON DELETE CASCADE,
    version integer NOT NULL,
    title text NOT NULL,
    program text NOT NULL,
    editor_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(message_id, version)
);

-- An old server can still tombstone messages during rollback.
-- +goose StatementBegin
CREATE FUNCTION remove_tombstoned_creation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM message_creations WHERE message_id = NEW.id;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER remove_tombstoned_creation
AFTER UPDATE OF deleted_at ON messages FOR EACH ROW
WHEN (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL)
EXECUTE FUNCTION remove_tombstoned_creation();

-- +goose Down
DROP TRIGGER remove_tombstoned_creation ON messages;
DROP FUNCTION remove_tombstoned_creation();
DROP TABLE creation_versions;
DROP TABLE message_creations;
