-- +goose Up
-- Owned by the chat module (spaces).
--
-- Whether someone joining through an invite gets a quiet "welcome" line
-- in the space's landing channel (docs/architecture/messaging.md →
-- System messages). On for every space, existing ones included.
--
-- Additive: an older binary ignores the column and posts nothing.
ALTER TABLE spaces ADD COLUMN welcome_new_members boolean NOT NULL DEFAULT true;

-- +goose Down
ALTER TABLE spaces DROP COLUMN welcome_new_members;
