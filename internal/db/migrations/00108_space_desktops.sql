-- +goose Up
-- The shared space is independent from chat messages and channel retention.
CREATE TABLE space_desktops (
    space_id uuid PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
    revision integer NOT NULL,
    document jsonb NOT NULL
);

-- +goose Down
DROP TABLE space_desktops;
