-- +goose Up
-- Owned by the chat module. Custom emoji (STOOP-697): one list for the
-- whole server, so they work in direct messages too, not one per space
-- (docs/architecture/messaging.md → Custom emoji).
--
-- file_id is the image the files module re-encoded: a PNG, or a GIF when
-- animated; still_file_id is an animated one's first frame as a PNG,
-- null for a still one. Removing an emoji deletes its row and then its
-- files, and the sweep leaves both alone while the row names them, so
-- neither foreign key needs a rule. Nor does created_by: an account is
-- never hard-deleted once anything points at it, and a deleted one keeps
-- its row.
--
-- Additive: an older binary never reads the table.
CREATE TABLE custom_emoji (
    id            uuid PRIMARY KEY,
    name          text NOT NULL UNIQUE CONSTRAINT custom_emoji_name CHECK (name ~ '^[a-z0-9_]{2,32}$'),
    file_id       uuid NOT NULL REFERENCES files (id),
    still_file_id uuid REFERENCES files (id),
    created_by    uuid NOT NULL REFERENCES users (id),
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE custom_emoji;
