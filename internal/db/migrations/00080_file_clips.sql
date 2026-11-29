-- +goose Up
-- Owned by the files module. A clip is an attachment recorded in the
-- composer: which kind, how long it runs, and for a voice clip one
-- loudness value per bar (64 bytes). All three are the sender's device's
-- word, for display; NULL on any other file and when not sent.
ALTER TABLE files ADD COLUMN clip text CHECK (clip IN ('voice', 'camera', 'screen'));
ALTER TABLE files ADD COLUMN duration_ms integer;
ALTER TABLE files ADD COLUMN waveform bytea;

-- +goose Down
ALTER TABLE files DROP COLUMN waveform;
ALTER TABLE files DROP COLUMN duration_ms;
ALTER TABLE files DROP COLUMN clip;
