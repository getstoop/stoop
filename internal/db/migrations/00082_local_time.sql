-- +goose Up
-- Owned by the auth module. time_zone is the IANA zone a device of the
-- person's last reported (the latest report from any device wins), empty
-- until the first; it is checked by the server before it is stored.
-- show_local_time is the person's switch for showing what time it is for
-- them on their profile; while it is off the zone goes to no one else.
ALTER TABLE users
    ADD COLUMN time_zone       text NOT NULL DEFAULT '' CHECK (length(time_zone) <= 64),
    ADD COLUMN show_local_time boolean NOT NULL DEFAULT true;

-- +goose Down
ALTER TABLE users
    DROP COLUMN show_local_time,
    DROP COLUMN time_zone;
