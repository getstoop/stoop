-- +goose Up
-- Owned by the auth module. accepted_terms_version is the highest version
-- of the terms of use the person has accepted; 0 means none. It only
-- moves forward (AuthService.AcceptTerms).
ALTER TABLE users
    ADD COLUMN accepted_terms_version integer NOT NULL DEFAULT 0
        CHECK (accepted_terms_version >= 0);

-- +goose Down
ALTER TABLE users DROP COLUMN accepted_terms_version;
