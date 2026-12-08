-- +goose Up
-- Owned by the chat module. Person reports (STOOP-636): a person reports
-- another person to the server's admins. user_reports is one case per
-- reported person at a time; user_report_filings is one row per person
-- who reported them in that case (internal/chat/user_reports.go).
--
-- Additive: an older binary never reads either table.
--
-- status is 1 open, 2 deactivated, 3 dismissed. Deleting an account only
-- marks the row, so neither cascade on users fires for one: the account
-- deletion path deletes the cases about the person and the filings they
-- made itself (internal/chat/departure.go).
CREATE TABLE user_reports (
    id         uuid PRIMARY KEY,
    subject_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    status     smallint NOT NULL CONSTRAINT user_reports_status CHECK (status IN (1, 2, 3)),
    closed_by  uuid REFERENCES users (id) ON DELETE SET NULL,
    closed_at  timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- One open case per person: a second report of them loses to this index
-- and joins the first case.
CREATE UNIQUE INDEX user_reports_open_subject_idx ON user_reports (subject_id)
    WHERE status = 1;
-- A person's cases of any status: the queue counts each listed case's
-- earlier ones by person, and account deletion deletes every case about
-- the person.
CREATE INDEX user_reports_subject_idx ON user_reports (subject_id);
-- The server's queue, newest first.
CREATE INDEX user_reports_queue_idx ON user_reports (status, id DESC);

-- reason is chat.v1.ReportReason, 1 to 5.
CREATE TABLE user_report_filings (
    report_id   uuid NOT NULL REFERENCES user_reports (id) ON DELETE CASCADE,
    reporter_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    reason      smallint NOT NULL CONSTRAINT user_report_filings_reason CHECK (reason BETWEEN 1 AND 5),
    note        text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (report_id, reporter_id)
);

-- +goose Down
-- Every case and filing is lost with the tables.
DROP TABLE user_report_filings;
DROP TABLE user_reports;
