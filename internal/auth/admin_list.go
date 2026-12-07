package auth

import (
	"context"
	"fmt"
)

// AdminSummary is one of the people who run the server, as any member may
// see them: nothing the admin page alone shows.
type AdminSummary struct {
	ID           string
	Username     string
	DisplayName  string
	AvatarFileID string
	IsOwner      bool
}

// ListAdmins lists the active person accounts with the admin role, the
// owner first, then by display name. Exposed for the instance module's
// UserAdmin port.
func (s *Service) ListAdmins(ctx context.Context) ([]AdminSummary, error) {
	rows, err := s.q.ListActiveAdmins(ctx)
	if err != nil {
		return nil, fmt.Errorf("list admins: %w", err)
	}
	admins := make([]AdminSummary, len(rows))
	for index, row := range rows {
		admins[index] = AdminSummary{
			ID: row.ID, Username: row.Username, DisplayName: row.DisplayName,
			AvatarFileID: deref(row.AvatarFileID), IsOwner: row.IsOwner,
		}
	}
	return admins, nil
}
