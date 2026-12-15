-- +goose Up
-- Owned by the chat module. A reaction may be a custom emoji (STOOP-698):
-- its emoji is then the emoji's token, <%ID:name>, the same as in a
-- message, and custom_emoji_id is that ID, so removing the emoji removes
-- its reactions and none outlives it (docs/architecture/messaging.md →
-- Custom emoji). The primary key is unchanged: one token per emoji.
--
-- Additive: an older binary never writes the column and reads the token
-- as an emoji string.
ALTER TABLE message_reactions
    ADD COLUMN custom_emoji_id uuid REFERENCES custom_emoji (id) ON DELETE CASCADE,
    ADD CONSTRAINT message_reactions_custom_emoji CHECK (
        custom_emoji_id IS NULL OR starts_with(emoji, '<%' || custom_emoji_id::text || ':')
    );

-- For the cascade when an emoji is removed.
CREATE INDEX message_reactions_custom_emoji_idx ON message_reactions (custom_emoji_id)
    WHERE custom_emoji_id IS NOT NULL;

-- +goose Down
ALTER TABLE message_reactions DROP COLUMN custom_emoji_id;
