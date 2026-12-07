package instance

import (
	"context"
	"fmt"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
)

// ListInstanceAdmins answers any signed-in caller with the people who run
// the server; the credential gate (internal/app/procedures.go) refuses a
// request with no session.
func (s *Service) ListInstanceAdmins(ctx context.Context, _ *connect.Request[instancev1.ListInstanceAdminsRequest]) (*connect.Response[instancev1.ListInstanceAdminsResponse], error) {
	admins, err := s.users.ListAdmins(ctx)
	if err != nil {
		return nil, fmt.Errorf("list admins: %w", err)
	}
	out := make([]*instancev1.InstanceAdmin, len(admins))
	for index, admin := range admins {
		out[index] = &instancev1.InstanceAdmin{
			UserId: admin.ID, Username: admin.Username, DisplayName: admin.DisplayName,
			AvatarFileId: admin.AvatarFileID, Owner: admin.IsOwner,
		}
	}
	return connect.NewResponse(&instancev1.ListInstanceAdminsResponse{Admins: out}), nil
}
