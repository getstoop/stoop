-- +goose Up
-- Owned by the chat module. The report activity kind (STOOP-621): a
-- moderator's item for an open case in a space they moderate
-- (internal/chat/report_activity.go). It names the case and the space and
-- no channel or message, so channel_id is no longer required. The item
-- goes with its case: closing a case deletes its items in the same
-- statement, and the cascade takes them when the case itself goes (its
-- channel or space deleted).
--
-- Additive: an older binary writes no report item, and its feed leaves
-- out a row with no channel. NOT VALID skips a scan of rows that all
-- hold an older kind and a channel.
ALTER TABLE activity_items
    ALTER COLUMN channel_id DROP NOT NULL,
    ADD COLUMN report_id uuid REFERENCES message_reports (id) ON DELETE CASCADE,
    DROP CONSTRAINT activity_items_kind_valid,
    ADD CONSTRAINT activity_items_kind_valid
        CHECK (kind IN ('mention', 'reply', 'dm', 'thread_reply', 'report')) NOT VALID,
    ADD CONSTRAINT activity_items_report_shape
        CHECK (CASE WHEN kind = 'report'
                    THEN report_id IS NOT NULL AND channel_id IS NULL AND message_id IS NULL
                    ELSE report_id IS NULL AND channel_id IS NOT NULL END) NOT VALID;

-- One item per case per moderator, and the foreign key to message_reports
-- (docs/architecture/data.md → Foreign keys).
CREATE UNIQUE INDEX activity_items_report_idx ON activity_items (report_id, user_id)
    WHERE report_id IS NOT NULL;

-- +goose Down
-- Every report item is lost; the cases stay. The kind constraint goes
-- back NOT VALID, as 00059 left it: nothing has validated it since.
DELETE FROM activity_items WHERE kind = 'report';
DROP INDEX activity_items_report_idx;
ALTER TABLE activity_items
    DROP CONSTRAINT activity_items_report_shape,
    DROP CONSTRAINT activity_items_kind_valid,
    ADD CONSTRAINT activity_items_kind_valid
        CHECK (kind IN ('mention', 'reply', 'dm', 'thread_reply')) NOT VALID,
    DROP COLUMN report_id,
    ALTER COLUMN channel_id SET NOT NULL;
