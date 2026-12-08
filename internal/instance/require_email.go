package instance

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/apierr"
)

// keyRequireEmail: whether every person must confirm an email address
// before using the server. Off unless the operator turns it on. Read by
// auth through its EmailRequirement port, which also checks that a link
// can be sent (docs/architecture/identity.md → Email address).
const keyRequireEmail = "require_email"

// RequireEmail is the setting as saved. Also the auth module's port.
func (s *Service) RequireEmail(ctx context.Context) (bool, error) {
	return s.readBool(ctx, keyRequireEmail, false)
}

// stageRequireEmail refuses turning it on while no confirmation link could
// be sent: email off, or no public URL to build the link on. Saving it on
// when it is already on is not a change, so a save of other settings
// never fails on it.
func (s *Service) stageRequireEmail(ctx context.Context, msg *instancev1.UpdateSettingsRequest, save *settingSave) error {
	if msg.RequireEmail == nil {
		return nil
	}
	if *msg.RequireEmail {
		already, err := s.RequireEmail(ctx)
		if err != nil {
			return err
		}
		if already {
			return nil
		}
		smtp, err := s.SMTPSettings(ctx)
		if err != nil {
			return err
		}
		if !smtp.on() {
			return apierr.Field(connect.CodeFailedPrecondition, "require_email",
				errors.New("Set up email before requiring an address."))
		}
		publicURL, err := s.PublicURL(ctx)
		if err != nil {
			return err
		}
		if publicURL == "" {
			return apierr.Field(connect.CodeFailedPrecondition, "require_email",
				errors.New("Set the server's public address before requiring an email address."))
		}
	}
	stageBool(save, keyRequireEmail, msg.RequireEmail)
	return nil
}
