-- +goose Up
-- Save a bounded checkpoint when code changes. Ordinary moves do not create versions.
CREATE TABLE space_app_versions (
    space_id uuid NOT NULL REFERENCES space_desktops(space_id) ON DELETE CASCADE,
    app_id text NOT NULL,
    revision integer NOT NULL,
    title text NOT NULL,
    source text NOT NULL,
    state jsonb NOT NULL,
    saved_by text NOT NULL,
    saved_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (space_id, app_id, revision)
);

-- +goose Down
DROP TABLE space_app_versions;
