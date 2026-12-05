package app_test

import (
	"strings"
	"testing"
)

const (
	contactRead     = "stoop.instance.v1.InstanceService/GetInstanceContact"
	contactSettings = "stoop.instance.v1.InstanceService/UpdateSettings"
	contactStatus   = "stoop.instance.v1.InstanceService/GetInstanceStatus"
	contactRegister = "stoop.auth.v1.AuthService/Register"
	noAccountsYet   = "This server isn't accepting new accounts yet."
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

	// The harness set one so that ada could be created.
	if got := read(ada); got != harnessContact {
		t.Errorf("a member reads the contact as %q, want %q", got, harnessContact)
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

// Until the server has a contact, the first account is the only one: an
// open sign-up, an invited one and one an admin makes are all refused with
// the same words. People, bots and sign-in that exist carry on.
func TestE2ENoAccountsWithoutAContact(t *testing.T) {
	site := newHarness(t)
	site.noContact = true
	// The first account is created with no contact set.
	casey := site.person("casey")
	if got := site.rpc(casey, contactRead, map[string]any{}).expect(t, "ok").str("contact"); got != "" {
		t.Errorf("a new server's contact = %q, want none", got)
	}
	spaceID, _ := site.space(casey, "The Stoop")
	code := site.invite(casey, spaceID)
	refused := func(token string, req map[string]any) {
		t.Helper()
		reply := site.rpc(token, contactRegister, req).expect(t, "permission_denied", noAccountsYet)
		if got := reply.field(); got != "" {
			t.Errorf("the refusal names the field %q, want none", got)
		}
	}
	ada := map[string]any{"username": "ada", "password": password}
	invited := map[string]any{"username": "ada", "password": password, "inviteCode": code}

	// Open registration, with and without an invite, and as the admin.
	refused("", ada)
	refused("", invited)
	refused(casey, ada)
	// Invite only: the same words whether the code is good, bad or absent.
	site.rpc(casey, contactSettings, map[string]any{"registrationPolicy": "REGISTRATION_POLICY_INVITE"}).expect(t, "ok")
	refused("", ada)
	refused("", invited)
	refused("", map[string]any{"username": "ada", "password": password, "inviteCode": "nope12345X"})
	refused(casey, ada)
	site.rpc("", "stoop.auth.v1.AuthService/Login", ada).expect(t, "unauthenticated")

	// What exists carries on: the admin signs in again, and makes a bot.
	site.rpc("", "stoop.auth.v1.AuthService/Login", map[string]any{"username": "casey", "password": password}).expect(t, "ok")
	site.bot(casey, "helper_bot")

	// With a contact, each way in works, and the invite was not spent.
	site.rpc(casey, contactSettings, map[string]any{"instanceContact": "casey@example.com"}).expect(t, "ok")
	joined := site.rpc("", contactRegister, invited).expect(t, "ok")
	if got := joined.str("joinedSpaceId"); got != spaceID {
		t.Errorf("the invited sign-up joined %q, want %q", got, spaceID)
	}
	site.rpc(casey, contactRegister, map[string]any{"username": "bea", "password": password}).expect(t, "ok")
	site.rpc(casey, contactSettings, map[string]any{"registrationPolicy": "REGISTRATION_POLICY_OPEN"}).expect(t, "ok")
	site.rpc("", contactRegister, map[string]any{"username": "cal", "password": password}).expect(t, "ok")
}
