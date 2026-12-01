package instance

import (
	"context"
	"errors"
	"fmt"
	"unicode"
	"unicode/utf8"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/text"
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
// clears it. It is one line: every run of whitespace, line breaks
// included, becomes one space. Refused when it holds a control character
// or a bidirectional override or isolate, when it has characters but none
// anyone can see, or when it is too long.
func stageInstanceDescription(_ context.Context, msg *instancev1.UpdateSettingsRequest, save *settingSave) error {
	if msg.InstanceDescription == nil {
		return nil
	}
	refuse := func(reason string) error {
		return apierr.Field(connect.CodeInvalidArgument, "instance_description", errors.New(reason))
	}
	description := text.OneLine(*msg.InstanceDescription)
	visible := description == ""
	for _, char := range description {
		switch {
		case unicode.IsControl(char):
			return refuse("the server description can't contain a control character")
		case (char >= '\u202a' && char <= '\u202e') || (char >= '\u2066' && char <= '\u2069'):
			return refuse("the server description can't contain a text direction override")
		case unicode.In(char, unicode.L, unicode.N, unicode.P, unicode.S):
			visible = true
		}
	}
	if !visible {
		return refuse("the server description needs at least one visible character")
	}
	if utf8.RuneCountInString(description) > MaxInstanceDescriptionRunes {
		return refuse(fmt.Sprintf("the server description must be %d characters or fewer", MaxInstanceDescriptionRunes))
	}
	save.write(keyInstanceDescription, description)
	return nil
}
