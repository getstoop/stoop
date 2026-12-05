package instance_test

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/instance"
)

func TestInstanceContact(t *testing.T) {
	svc := instance.New(dbtest.New(t), newFakeUsers())
	admin := as("a", authctx.RoleAdmin)
	ctx := context.Background()
	save := func(who context.Context, contact string) error {
		_, err := svc.UpdateSettings(who, connect.NewRequest(&instancev1.UpdateSettingsRequest{InstanceContact: &contact}))
		return err
	}
	saved := func() string {
		t.Helper()
		contact, err := svc.InstanceContact(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return contact
	}
	// refused checks a refusal says message; that it names the field is
	// checked over HTTP (internal/app).
	refused := func(err error, message string) {
		t.Helper()
		if code(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), message) {
			t.Errorf("got %v, want invalid_argument with %q", err, message)
		}
	}
	const (
		badValue  = "Enter a link that starts with https://, or one email address."
		cantEmpty = "A contact can be changed, but not removed."
	)

	// Nothing seeds one, and saving none while there is none is no change.
	if err := svc.Seed(ctx, instance.Defaults{}); err != nil {
		t.Fatal(err)
	}
	if got := saved(); got != "" {
		t.Errorf("unset contact = %q, want empty", got)
	}
	if err := save(admin, "  "); err != nil {
		t.Errorf("saving no contact while there is none: %v", err)
	}

	for _, bad := range []string{
		"http://example.com/contact",
		"https://",
		"https:///contact",
		"https://user:secret@example.com/",
		"https://example.com/a b",
		"https://example.com/\nhttps://example.org/",
		"ftp://example.com",
		"example.com/contact",
		"mailto:admin@example.com",
		"Admin <admin@example.com>",
		"<admin@example.com>",
		"admin@example.com, other@example.com",
		"admin@example.com other@example.com",
		"admin@",
		"just some words",
		"https://example.com/\u202e",
		"https://exa\u200bmple.com",
		"admin\u200b@example.com",
		"admin@example.com\u00ad",
		"HTTPS://example.com/contact",
		"https://example.com:99999/contact",
		"https://example.com:0/contact",
		"Https://example.com/contact",
		"admin@example.com?subject=hello",
		"admin?cc=other@example.com",
		"admin@example.com&cc=other@example.com",
		"admin@example.com#top",
		"admin%40example.com@example.com",
		"https://example.com/" + strings.Repeat("a", instance.MaxInstanceContactRunes),
	} {
		refused(save(admin, bad), badValue)
	}
	if got := saved(); got != "" {
		t.Errorf("a refused save left the contact %q", got)
	}

	// A member can't set it.
	if err := save(as("m", authctx.RoleMember), "member@example.com"); code(err) != connect.CodePermissionDenied {
		t.Errorf("member save: %v", err)
	}

	for _, good := range []string{
		"admin@example.com",
		"https://example.com",
		"https://example.com/contact?from=stoop#form",
		"first.last+stoop@example.com",
		"https://example.com:8443/contact",
	} {
		if err := save(admin, "  "+good+"\n"); err != nil {
			t.Errorf("save %q: %v", good, err)
		}
		if got := saved(); got != good {
			t.Errorf("contact = %q, want %q", got, good)
		}
	}

	// Once set it can be changed, but not emptied.
	refused(save(admin, ""), cantEmpty)
	refused(save(admin, " \n "), cantEmpty)
	if got := saved(); got != "https://example.com:8443/contact" {
		t.Errorf("a refused clear left the contact %q", got)
	}

	// A save that leaves the field out keeps it.
	name := "The Bramblewood"
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{InstanceName: &name})); err != nil {
		t.Fatal(err)
	}
	if got := saved(); got != "https://example.com:8443/contact" {
		t.Errorf("after renaming the server, the contact = %q", got)
	}

	// The read hands it to any caller the gate let through, and the public
	// status says nothing of it.
	res, err := svc.GetInstanceContact(as("m", authctx.RoleMember), connect.NewRequest(&instancev1.GetInstanceContactRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Contact != "https://example.com:8443/contact" {
		t.Errorf("GetInstanceContact = %q", res.Msg.Contact)
	}
}
