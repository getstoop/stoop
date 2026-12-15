package instance

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
)

// The emoji_creation setting: who may add custom emoji. Chat enforces it
// through its EmojiPolicy port.

const keyEmojiCreation = "emoji_creation"

// EmojiCreation is who may add custom emoji.
type EmojiCreation string

const (
	EmojiCreationAdmins      EmojiCreation = "admins"
	EmojiCreationSpaceAdmins EmojiCreation = "space_admins"
)

var emojiCreations = newEnumSetting(map[EmojiCreation]instancev1.EmojiCreationPolicy{
	EmojiCreationAdmins:      instancev1.EmojiCreationPolicy_EMOJI_CREATION_POLICY_ADMINS,
	EmojiCreationSpaceAdmins: instancev1.EmojiCreationPolicy_EMOJI_CREATION_POLICY_SPACE_ADMINS,
}, instancev1.EmojiCreationPolicy_EMOJI_CREATION_POLICY_ADMINS)

// EmojiCreationPolicy is the current setting, server admins when unset.
func (s *Service) EmojiCreationPolicy(ctx context.Context) (EmojiCreation, error) {
	v, err := s.readSetting(ctx, keyEmojiCreation, string(EmojiCreationAdmins))
	return EmojiCreation(v), err
}

// SpaceAdminsMayAddEmoji satisfies the chat module's port.
func (s *Service) SpaceAdminsMayAddEmoji(ctx context.Context) (bool, error) {
	p, err := s.EmojiCreationPolicy(ctx)
	return p == EmojiCreationSpaceAdmins, err
}

func stageEmojiCreation(_ context.Context, msg *instancev1.UpdateSettingsRequest, save *settingSave) error {
	if msg.EmojiCreation == nil {
		return nil
	}
	policy, ok := emojiCreations.fromProto(*msg.EmojiCreation)
	if !ok {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("emoji_creation must be admins or space_admins"))
	}
	save.write(keyEmojiCreation, policy)
	return nil
}
