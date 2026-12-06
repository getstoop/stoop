package app_test

import (
	"strings"
	"testing"
)

const (
	contactRead     = "stoop.instance.v1.InstanceService/GetInstanceContact"
	contactSettings = "stoop.instance.v1.InstanceService/UpdateSettings"
	contactStatus   = "stoop.instance.v1.InstanceService/GetInstanceStatus"
)

// The server's contact is for the people on it: any signed-in member
// reads it, nobody reads it signed out, and only an admin sets it.
func TestE2EInstanceContact(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	ada := site.person("ada")
	read := func(token string) string {
		t.Helper()
		return site.rpc(token, contactRead, map[string]any{}).expect(t, "ok").str("contact")
	}

	// A server starts with none, and takes accounts all the same.
	if got := read(ada); got != "" {
		t.Errorf("a new server's contact = %q, want none", got)
	}
	site.rpc("", contactRead, map[string]any{}).expect(t, "unauthenticated")

	site.rpc(ada, contactSettings, map[string]any{"instanceContact": "ada@example.com"}).expect(t, "permission_denied")
	site.rpc("", contactSettings, map[string]any{"instanceContact": "anyone@example.com"}).expect(t, "unauthenticated")

	const link = "https://example.com/contact"
	saved := site.rpc(casey, contactSettings, map[string]any{"instanceContact": "  " + link + "  "}).expect(t, "ok")
	if got := read(ada); got != link {
		t.Errorf("after a change a member reads %q, want %q", got, link)
	}
	if got := read(casey); got != link {
		t.Errorf("after a change the admin reads %q, want %q", got, link)
	}

	// Neither the save's answer nor the public status carries it.
	if strings.Contains(saved.raw, "example.com") {
		t.Errorf("the save answered with the contact: %s", saved.raw)
	}
	for _, token := range []string{"", ada, casey} {
		if status := site.rpc(token, contactStatus, map[string]any{}).expect(t, "ok"); strings.Contains(status.raw, "example.com") || strings.Contains(strings.ToLower(status.raw), "contact") {
			t.Errorf("the public status carries the contact: %s", status.raw)
		}
	}

	// A bad value and an empty one are refused on the field, and change
	// nothing.
	bad := site.rpc(casey, contactSettings, map[string]any{"instanceContact": "http://example.com/contact"}).
		expect(t, "invalid_argument", "Enter a link that starts with https://, or one email address.")
	if got := bad.field(); got != "instance_contact" {
		t.Errorf("a bad contact names the field %q", got)
	}
	empty := site.rpc(casey, contactSettings, map[string]any{"instanceContact": ""}).
		expect(t, "invalid_argument", "A contact can be changed, but not removed.")
	if got := empty.field(); got != "instance_contact" {
		t.Errorf("an emptied contact names the field %q", got)
	}
	if got := read(ada); got != link {
		t.Errorf("refused saves left the contact %q", got)
	}
}
