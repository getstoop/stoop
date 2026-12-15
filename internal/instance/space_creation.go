package instance

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
)

const keySpaceCreation = "space_creation"

// SpaceCreation is who may create spaces.
type SpaceCreation string

const (
	SpaceCreationAdmins SpaceCreation = "admins"
	// SpaceCreationSpaceAdmins adds the owners and admins of any space.
	SpaceCreationSpaceAdmins SpaceCreation = "space_admins"
)

var spaceCreations = newEnumSetting(map[SpaceCreation]instancev1.SpaceCreationPolicy{
	SpaceCreationAdmins:      instancev1.SpaceCreationPolicy_SPACE_CREATION_POLICY_ADMINS,
	SpaceCreationSpaceAdmins: instancev1.SpaceCreationPolicy_SPACE_CREATION_POLICY_SPACE_ADMINS,
}, instancev1.SpaceCreationPolicy_SPACE_CREATION_POLICY_ADMINS)

// SpaceCreationPolicy is the current setting.
func (s *Service) SpaceCreationPolicy(ctx context.Context) (SpaceCreation, error) {
	v, err := s.readSetting(ctx, keySpaceCreation, string(SpaceCreationAdmins))
	return SpaceCreation(v), err
}

// SpaceAdminsMayCreateSpaces satisfies the chat module's port.
func (s *Service) SpaceAdminsMayCreateSpaces(ctx context.Context) (bool, error) {
	p, err := s.SpaceCreationPolicy(ctx)
	return p == SpaceCreationSpaceAdmins, err
}

func stageSpaceCreation(_ context.Context, msg *instancev1.UpdateSettingsRequest, save *settingSave) error {
	if msg.SpaceCreation == nil {
		return nil
	}
	policy, ok := spaceCreations.fromProto(*msg.SpaceCreation)
	if !ok {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("space_creation must be admins or space_admins"))
	}
	save.write(keySpaceCreation, policy)
	return nil
}
