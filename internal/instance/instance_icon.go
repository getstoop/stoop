package instance

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/getstoop/stoop/internal/dbgen"
)

// keyInstanceIcon: the file id of the server's icon, shown beside its
// name. Nothing seeds it; unset and empty both mean no icon. The files
// module owns the file and is the only writer, through SetInstanceIcon.
const keyInstanceIcon = "instance_icon"

// InstanceIcon is the server icon's file id, or empty when there is none.
func (s *Service) InstanceIcon(ctx context.Context) (string, error) {
	return s.readSetting(ctx, keyInstanceIcon, "")
}

// SetInstanceIcon points the server at a new icon file (or clears it with
// "") and returns the file id it replaced, "" if none. Exposed for the
// files module's port, which owns the file rows and deletes the old one
// after this returns. No permission is checked here: files asks for
// instance.settings.manage when the request comes in, and the
// normalise_image job that calls this carries no identity.
func (s *Service) SetInstanceIcon(ctx context.Context, fileID string) (previous string, err error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := s.q.WithTx(tx)
	// The lock below needs a row to hold: a server that never had an icon
	// gets an empty one first, so two first calls still take turns.
	none, _ := json.Marshal("")
	if err := queries.SeedSetting(ctx, dbgen.SeedSettingParams{Key: keyInstanceIcon, Value: none}); err != nil {
		return "", fmt.Errorf("seed %s: %w", keyInstanceIcon, err)
	}
	raw, err := queries.GetSettingForUpdate(ctx, keyInstanceIcon)
	if err != nil {
		return "", fmt.Errorf("read %s: %w", keyInstanceIcon, err)
	}
	if err := json.Unmarshal(raw, &previous); err != nil {
		return "", fmt.Errorf("decode %s: %w", keyInstanceIcon, err)
	}
	next, _ := json.Marshal(fileID)
	if err := queries.UpsertSetting(ctx, dbgen.UpsertSettingParams{Key: keyInstanceIcon, Value: next}); err != nil {
		return "", fmt.Errorf("write %s: %w", keyInstanceIcon, err)
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	return previous, nil
}
