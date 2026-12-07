-- +goose Up
-- Owned by the chat module. The person report activity kind (STOOP-637):
-- a server admin's item for an open case about a person
-- (internal/chat/user_report_activity.go). It names the case and its
-- latest reporter and nothing else: no space, channel or message, and
-- never the person reported. space_id is already nullable (a direct
-- message has none). The item goes with its case: closing a case deletes
-- its items in the same statement, and the cascade takes them when the
-- case itself goes (the sweep, or an account deleted).
--
-- Additive: an older binary writes no person report item, and its feed
-- leaves out a row with no channel. NOT VALID skips a scan of rows that
-- all hold an older kind and the shape 00085 gave them.
ALTER TABLE activity_items
    ADD COLUMN user_report_id uuid REFERENCES user_reports (id) ON DELETE CASCADE,
    DROP CONSTRAINT activity_items_kind_valid,
    ADD CONSTRAINT activity_items_kind_valid
        CHECK (kind IN ('mention', 'reply', 'dm', 'thread_reply', 'report', 'user_report')) NOT VALID,
    DROP CONSTRAINT activity_items_report_shape,
    ADD CONSTRAINT activity_items_shape
        CHECK (CASE kind
                    WHEN 'report'
                    THEN report_id IS NOT NULL AND user_report_id IS NULL
                         AND channel_id IS NULL AND message_id IS NULL
                    WHEN 'user_report'
                    THEN user_report_id IS NOT NULL AND report_id IS NULL
                         AND channel_id IS NULL AND message_id IS NULL AND space_id IS NULL
                    ELSE report_id IS NULL AND user_report_id IS NULL AND channel_id IS NOT NULL END) NOT VALID;

-- One item per case per admin, and the foreign key to user_reports
-- (docs/architecture/data.md → Foreign keys).
CREATE UNIQUE INDEX activity_items_user_report_idx ON activity_items (user_report_id, user_id)
    WHERE user_report_id IS NOT NULL;

-- +goose Down
-- Every person report item is lost; the cases stay. Both constraints go
-- back NOT VALID, as 00085 left them.
DELETE FROM activity_items WHERE kind = 'user_report';
DROP INDEX activity_items_user_report_idx;
ALTER TABLE activity_items
    DROP CONSTRAINT activity_items_shape,
    ADD CONSTRAINT activity_items_report_shape
        CHECK (CASE WHEN kind = 'report'
                    THEN report_id IS NOT NULL AND channel_id IS NULL AND message_id IS NULL
                    ELSE report_id IS NULL AND channel_id IS NOT NULL END) NOT VALID,
    DROP CONSTRAINT activity_items_kind_valid,
    ADD CONSTRAINT activity_items_kind_valid
        CHECK (kind IN ('mention', 'reply', 'dm', 'thread_reply', 'report')) NOT VALID,
    DROP COLUMN user_report_id;
