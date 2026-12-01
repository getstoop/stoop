package instance

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/apierr"
)

// keyInstanceDescription: a short public line shown beside the server's
// name. Nothing seeds it; unset and empty both mean no description.
const keyInstanceDescription = "instance_description"

// MaxInstanceDescriptionRunes bounds the description in characters, not
// bytes.
const MaxInstanceDescriptionRunes = 160

// InstanceDescription is the saved description, or empty when there is none.
func (s *Service) InstanceDescription(ctx context.Context) (string, error) {
	return s.readSetting(ctx, keyInstanceDescription, "")
}

// stageInstanceDescription validates a save of the description; empty
// clears it. It is one line: surrounding whitespace is dropped and every
// run of whitespace inside, line breaks included, becomes one space.
func stageInstanceDescription(_ context.Context, msg *instancev1.UpdateSettingsRequest, save *settingSave) error {
	if msg.InstanceDescription == nil {
		return nil
	}
	description := strings.Join(strings.Fields(*msg.InstanceDescription), " ")
	if utf8.RuneCountInString(description) > MaxInstanceDescriptionRunes {
		return apierr.Field(connect.CodeInvalidArgument, "instance_description",
			fmt.Errorf("the server description must be %d characters or fewer", MaxInstanceDescriptionRunes))
	}
	save.write(keyInstanceDescription, description)
	return nil
}
