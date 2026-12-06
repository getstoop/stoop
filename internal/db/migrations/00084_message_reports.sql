-- +goose Up
-- Owned by the chat module. Content reports (STOOP-617): a member reports
-- a channel message to the space's moderators. message_reports is one
-- case per reported message, with a copy of what was reported;
-- message_report_filings is one row per person who reported it
-- (internal/chat/reports.go).
--
-- Additive: an older binary never reads either table.
--
-- message_id goes null when the retention sweep hard-deletes the message,
-- so the case outlives it. status is 1 open, 2 removed, 3 dismissed.
CREATE TABLE message_reports (
    id              uuid PRIMARY KEY,
    space_id        uuid NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
    channel_id      uuid NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    message_id      uuid REFERENCES messages (id) ON DELETE SET NULL,
    author_id       uuid REFERENCES users (id) ON DELETE SET NULL,
    message_sent_at timestamptz NOT NULL,
    snapshot_text   text NOT NULL,
    snapshot_files  text[] NOT NULL,
    status          smallint NOT NULL CONSTRAINT message_reports_status CHECK (status IN (1, 2, 3)),
    closed_by       uuid REFERENCES users (id) ON DELETE SET NULL,
    closed_at       timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now()
);

-- One open case per message: a second report of it loses to this index
-- and joins the first case.
CREATE UNIQUE INDEX message_reports_open_message_idx ON message_reports (message_id)
    WHERE status = 1;
-- The foreign key to messages, which are deleted in bulk
-- (docs/architecture/data.md → Foreign keys), for cases of any status.
CREATE INDEX message_reports_message_idx ON message_reports (message_id)
    WHERE message_id IS NOT NULL;
-- A space's queue, newest first.
CREATE INDEX message_reports_space_idx ON message_reports (space_id, status, id DESC);

-- reason is chat.v1.ReportReason, 1 to 5.
CREATE TABLE message_report_filings (
    report_id   uuid NOT NULL REFERENCES message_reports (id) ON DELETE CASCADE,
    reporter_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    reason      smallint NOT NULL CONSTRAINT message_report_filings_reason CHECK (reason BETWEEN 1 AND 5),
    note        text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (report_id, reporter_id)
);

-- +goose Down
-- Every case and filing is lost with the tables.
DROP TABLE message_report_filings;
DROP TABLE message_reports;
