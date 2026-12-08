-- +goose Up
-- Owned by the chat module. Events (STOOP-643): an event is a messages
-- row of kind 10, its card, plus one row here keyed by that message
-- (internal/chat/scheduled_events.go). The title is the message's
-- content and the creator its author, so neither is a column.
-- scheduled_event_responses holds who is going and who can't.
-- docs/architecture/messaging.md → Events.
--
-- Additive: an older binary never reads either table. Both primary keys
-- lead with message_id, which the retention sweep's bulk delete of
-- messages needs (data.md → Foreign keys). A place is at most one of a
-- voice room, an address and a link; none once its voice room is
-- deleted. started_at is when the start line was posted or skipped, and
-- revision counts the edits and the cancel.
CREATE TABLE scheduled_events (
    message_id       uuid PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
    channel_id       uuid NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    details          text NOT NULL DEFAULT '',
    starts_at        timestamptz NOT NULL,
    ends_at          timestamptz,
    voice_channel_id uuid REFERENCES channels (id) ON DELETE SET NULL,
    address          text NOT NULL DEFAULT '',
    link             text NOT NULL DEFAULT '',
    cancelled_at     timestamptz,
    cancelled_by     uuid REFERENCES users (id),
    started_at       timestamptz,
    revision         integer NOT NULL DEFAULT 0,
    CONSTRAINT scheduled_events_ends_after_start CHECK (ends_at IS NULL OR ends_at > starts_at),
    CONSTRAINT scheduled_events_one_place
        CHECK ((voice_channel_id IS NOT NULL)::int + (address <> '')::int + (link <> '')::int <= 1)
);

-- The start job reads what is due; a channel's cap and a space's list
-- read by channel.
CREATE INDEX scheduled_events_due ON scheduled_events (starts_at)
    WHERE started_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX scheduled_events_by_channel ON scheduled_events (channel_id, starts_at);

CREATE TABLE scheduled_event_responses (
    message_id uuid NOT NULL REFERENCES scheduled_events (message_id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    going      boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (message_id, user_id)
);

-- +goose Down
-- Events and their answers are lost with the tables. A card and the
-- lines about it stay: to the schema below this line they are system
-- rows of a kind the binary does not know, which it already reads.
DROP TABLE scheduled_event_responses;
DROP TABLE scheduled_events;
