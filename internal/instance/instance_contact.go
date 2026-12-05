package instance

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/config"
)

// keyInstanceContact: how to reach whoever runs the server, an https link
// or one email address. Nothing seeds it, and while there is none only the
// first account can be created (auth's ServerContact port). Shown to
// signed-in callers only: it is not part of the public status.
const keyInstanceContact = "instance_contact"

// MaxInstanceContactRunes bounds the contact in characters, not bytes.
const MaxInstanceContactRunes = 500

// InstanceContact is the saved contact, or empty when there is none. It
// also satisfies the auth module's ServerContact port.
func (s *Service) InstanceContact(ctx context.Context) (string, error) {
	return s.readSetting(ctx, keyInstanceContact, "")
}

// GetInstanceContact answers any signed-in caller; the credential gate
// (internal/app/procedures.go) refuses a request with no session.
func (s *Service) GetInstanceContact(ctx context.Context, _ *connect.Request[instancev1.GetInstanceContactRequest]) (*connect.Response[instancev1.GetInstanceContactResponse], error) {
	contact, err := s.InstanceContact(ctx)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&instancev1.GetInstanceContactResponse{Contact: contact}), nil
}

// stageInstanceContact validates a save of the contact. Surrounding
// whitespace is trimmed. Empty is refused once a contact is saved, and is
// nothing to save before that.
func (s *Service) stageInstanceContact(ctx context.Context, msg *instancev1.UpdateSettingsRequest, save *settingSave) error {
	if msg.InstanceContact == nil {
		return nil
	}
	refuse := func(reason string) error {
		return apierr.Field(connect.CodeInvalidArgument, "instance_contact", errors.New(reason))
	}
	contact := strings.TrimSpace(*msg.InstanceContact)
	if contact == "" {
		current, err := s.InstanceContact(ctx)
		if err != nil {
			return err
		}
		if current != "" {
			return refuse("A contact can be changed, but not removed.")
		}
		return nil
	}
	if !validContact(contact) {
		return refuse("Enter a link that starts with https://, or one email address.")
	}
	save.write(keyInstanceContact, contact)
	return nil
}

// validContact reports whether contact, already trimmed, is one line
// holding either an https link with a host or one bare email address. A
// client tells the two apart by the lowercase "https://" it starts with,
// so no other spelling of the scheme is taken. Characters nobody can see
// are refused, and so is an address holding a character that would start
// or continue a query once a client writes it after "mailto:".
func validContact(contact string) bool {
	if utf8.RuneCountInString(contact) > MaxInstanceContactRunes {
		return false
	}
	for _, char := range contact {
		// Cf is the invisible formatting characters: zero-width ones and
		// the text direction marks, overrides and isolates.
		if unicode.IsSpace(char) || unicode.IsControl(char) || unicode.Is(unicode.Cf, char) {
			return false
		}
	}
	if strings.HasPrefix(contact, "https://") {
		link, ok := config.HTTPURL(contact)
		return ok && link.Scheme == "https" && link.Hostname() != "" && link.User == nil && validPort(link.Port())
	}
	return !strings.ContainsAny(contact, "?#%&") && bareAddress(contact)
}

// validPort reports whether port, as a link writes it, is absent or one a
// browser will open: Go parses any run of digits as a port.
func validPort(port string) bool {
	if port == "" {
		return true
	}
	number, err := strconv.Atoi(port)
	return err == nil && number >= 1 && number <= 65535
}
