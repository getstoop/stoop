-- +goose Up
-- Owned by the chat module. The Activity sidebar's Reactions tab
-- (ListReactionCards) wants the reactions of the last 30 days: without
-- this it reads every reaction the server ever stored each time the tab
-- opens. Expand only: the previous release ignores it. A plain build:
-- nothing else writes during migration, and CONCURRENTLY would wait
-- forever on a second instance queued behind the migration lock.
CREATE INDEX message_reactions_recent_idx ON message_reactions (created_at);

-- +goose Down
DROP INDEX message_reactions_recent_idx;
