-- +goose Up
-- Owned by the files module. A clip is an attachment recorded in the
-- composer: which kind, how long it runs, and for a voice clip one
-- loudness value per bar (64 bytes). All three are the sender's device's
-- word, for display; NULL on any other file, when not sent, and once the
-- file has expired.
ALTER TABLE files ADD COLUMN clip text CHECK (clip IN ('voice', 'camera', 'screen'));
ALTER TABLE files ADD COLUMN duration_ms integer CHECK (duration_ms BETWEEN 1 AND 3600000);
ALTER TABLE files ADD COLUMN waveform bytea CHECK (octet_length(waveform) = 64);
-- Only a clip has a length, and only a voice clip a waveform.
ALTER TABLE files ADD CONSTRAINT files_clip_fields_check CHECK (
  (duration_ms IS NULL OR clip IS NOT NULL)
  AND (waveform IS NULL OR (clip IS NOT NULL AND clip = 'voice'))
);

-- +goose Down
ALTER TABLE files DROP CONSTRAINT files_clip_fields_check;
ALTER TABLE files DROP COLUMN waveform;
ALTER TABLE files DROP COLUMN duration_ms;
ALTER TABLE files DROP COLUMN clip;
