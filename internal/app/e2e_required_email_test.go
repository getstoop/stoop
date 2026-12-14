package app_test

import (
	"net/http"
	"sort"
	"strings"
	"testing"

	"github.com/getstoop/stoop/internal/app"
)

// heldSite is a server with email set up and an address required: casey
// is its owner, riley a member in casey's space with no address, signed
// in, with a personal token made before the switch, and a bot with a token
// in the same channel.
type heldSite struct {
	*harness
	casey, riley, rileyToken, botToken string
	channelID, fileID                  string
	confirm                            func(userID, address string) string
}

func newHeldSite(t *testing.T) heldSite {
	t.Helper()
	site, pool, casey := emailHarness(t)
	spaceID, channelID := site.space(casey, "The Stoop")
	riley := site.person("riley")
	site.join(riley, site.invite(casey, spaceID))
	rileyToken := site.pat(riley, "messages.read")
	bot := site.bot(casey, "relay")
	site.addBot(casey, bot, spaceID)
	botToken := site.botToken(casey, bot, spaceID, "messages.post")
	fileID := site.upload(casey, channelID, "note.txt", "hello").expectStatus(t, http.StatusCreated).str("id")
	site.rpc(casey, email+"UpdateSettings", map[string]any{"requireEmail": true}).expect(t, "ok")
	return heldSite{
		harness: site, casey: casey, riley: riley, rileyToken: rileyToken, botToken: botToken,
		channelID: channelID, fileID: fileID,
		confirm: func(userID, address string) string { return storeConfirmLink(t, pool, userID, address) },
	}
}

// expectHeld asserts the refusal of a held caller: its code, its sentence
// and the header a client keys its email step on.
func (r reply) expectHeld(t *testing.T) {
	t.Helper()
	r.expect(t, "failed_precondition", "Add an email address to carry on.")
	if got := r.header.Get("Stoop-Email"); got != "required" {
		t.Errorf("Stoop-Email header = %q, want required", got)
	}
}

func emailRequired(me reply) bool {
	required, _ := me.body["emailRequired"].(bool)
	return required
}

// A member without an address is held on every path but the few that add
// one, and confirming the link lifts the hold on the same session.
func TestE2ERequiredEmailHoldsAndLifts(t *testing.T) {
	site := newHeldSite(t)
	riley := site.riley

	// Refused: an ordinary call, the session's socket, an upload, a
	// download, and the personal token.
	site.send(riley, site.channelID, "hello").expectHeld(t)
	site.list(site.rileyToken, site.channelID).expectHeld(t)
	if status := site.socket(riley); status != http.StatusForbidden {
		t.Errorf("socket = %d, want 403", status)
	}
	upload := site.upload(riley, site.channelID, "a.txt", "hi").expectStatus(t, http.StatusForbidden)
	download := site.get(riley, "/files/"+site.fileID).expectStatus(t, http.StatusForbidden)
	for name, refusal := range map[string]reply{"upload": upload, "download": download} {
		if refusal.header.Get("Stoop-Email") != "required" {
			t.Errorf("%s refusal has no Stoop-Email header", name)
		}
	}

	// Served: who am I, the terms, confirming it's them, and adding an
	// address.
	me := site.rpc(riley, accountAuth+"GetMe", map[string]any{}).expect(t, "ok")
	if !emailRequired(me) {
		t.Errorf("GetMe email_required = false while held: %s", me.raw)
	}
	rileyID := me.str("user.id")
	site.rpc(riley, accountAuth+"AcceptTerms", map[string]any{"version": 1}).expect(t, "ok")
	// Confirm it's you reads these before it asks.
	site.rpc(riley, accountAuth+"ListIdentities", map[string]any{}).expect(t, "ok")
	site.rpc(riley, accountAuth+"ListSessions", map[string]any{}).expect(t, "ok")
	site.rpc(riley, accountAuth+"RequestEmailChange", map[string]any{"address": "riley@example.org"}).expect(t, "ok")
	site.rpc(riley, accountAuth+"ResendEmailConfirmation", map[string]any{}).expect(t, "ok")
	site.rpc(riley, accountAuth+"CancelEmailChange", map[string]any{}).expect(t, "ok")
	site.rpc(riley, accountAuth+"RequestEmailChange", map[string]any{"address": "riley@example.com"}).expect(t, "ok")

	// A pending address doesn't count.
	site.send(riley, site.channelID, "hello").expectHeld(t)

	link := site.confirm(rileyID, "riley@example.com")
	site.rpc("", accountAuth+"ConfirmEmail", map[string]any{"token": link}).expect(t, "ok")

	// Lifted on the same session, with no new sign-in.
	if emailRequired(site.rpc(riley, accountAuth+"GetMe", map[string]any{}).expect(t, "ok")) {
		t.Error("GetMe still says email_required after the address was confirmed")
	}
	site.send(riley, site.channelID, "here now").expect(t, "ok")
	site.list(site.rileyToken, site.channelID).expect(t, "ok")
	if status := site.socket(riley); status != http.StatusSwitchingProtocols {
		t.Errorf("socket after confirming = %d, want 101", status)
	}
	site.get(riley, "/files/"+site.fileID).expectStatus(t, http.StatusOK)

	// And the address can't now be removed.
	site.rpc(riley, accountAuth+"RemoveEmail", map[string]any{}).expect(t, "failed_precondition", "This server requires an email address.")
}

// The link's page asks on load with only_if_mine: only the held person's
// own session confirms, and a call that is not theirs leaves the link good.
func TestE2ERequiredEmailConfirmsOnLoadForItsOwnSession(t *testing.T) {
	site := newHeldSite(t)
	riley := site.riley
	rileyID := site.userID(riley)
	site.rpc(riley, accountAuth+"RequestEmailChange", map[string]any{"address": "riley@example.com"}).expect(t, "ok")
	link := site.confirm(rileyID, "riley@example.com")
	onLoad := map[string]any{"token": link, "onlyIfMine": true}

	for name, credential := range map[string]string{"signed out": "", "another account": site.casey, "a personal token": site.rileyToken} {
		answer := site.rpc(credential, accountAuth+"ConfirmEmail", onLoad).expect(t, "ok")
		if confirmed, _ := answer.body["confirmed"].(bool); confirmed {
			t.Errorf("%s confirmed riley's address: %s", name, answer.raw)
		}
	}
	site.send(riley, site.channelID, "hello").expectHeld(t)

	answer := site.rpc(riley, accountAuth+"ConfirmEmail", onLoad).expect(t, "ok")
	if confirmed, _ := answer.body["confirmed"].(bool); !confirmed {
		t.Fatalf("riley's own session did not confirm: %s", answer.raw)
	}
	site.send(riley, site.channelID, "here now").expect(t, "ok")
}

// Signing out, signing in again and deleting the account work while held.
func TestE2ERequiredEmailLetsAHeldPersonLeave(t *testing.T) {
	site := newHeldSite(t)
	second := site.rpc("", accountAuth+"Login", map[string]any{"username": "riley", "password": password}).expect(t, "ok").str("token")

	reauthed := site.rpc(site.riley, accountAuth+"Reauthenticate", map[string]any{"password": password}).expect(t, "ok")
	if reauthed.str("token") == "" {
		t.Errorf("Reauthenticate gave no new session: %s", reauthed.raw)
	}
	site.rpc(second, accountAuth+"Logout", map[string]any{}).expect(t, "ok")
	site.rpc(reauthed.str("token"), accountAuth+"DeleteAccount", map[string]any{}).expect(t, "ok")
}

// Admins, the owner included, and bots are never held; with email off the
// setting holds nobody.
func TestE2ERequiredEmailSparesAdminsBotsAndAnOffSwitch(t *testing.T) {
	site := newHeldSite(t)
	dee := site.person("dee")
	deeID := site.userID(dee)
	site.rpc(site.casey, email+"SetUserRole", map[string]any{"userId": deeID, "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")

	site.send(site.casey, site.channelID, "owner here").expect(t, "ok")
	if emailRequired(site.rpc(site.casey, accountAuth+"GetMe", map[string]any{}).expect(t, "ok")) {
		t.Error("the owner is held")
	}
	site.rpc(dee, "stoop.chat.v1.ChatService/ListSpaces", map[string]any{}).expect(t, "ok")
	site.rpc(dee, accountAuth+"RemoveEmail", map[string]any{}).expect(t, "ok")
	site.send(site.botToken, site.channelID, "bot here").expect(t, "ok")
	site.send(site.riley, site.channelID, "held").expectHeld(t)

	// Email off: the setting stays on but nobody is held.
	site.rpc(site.casey, email+"UpdateEmailSettings", map[string]any{"smtp": map[string]any{
		"enabled": false, "host": "smtp.example.net", "security": "SMTP_SECURITY_STARTTLS",
		"fromAddress": "stoop@example.net", "hourlyLimit": 100,
	}}).expect(t, "ok")
	site.send(site.riley, site.channelID, "free again").expect(t, "ok")
	if emailRequired(site.rpc(site.riley, accountAuth+"GetMe", map[string]any{}).expect(t, "ok")) {
		t.Error("GetMe says email_required while the server can't send email")
	}
	if status := site.socket(site.riley); status != http.StatusSwitchingProtocols {
		t.Errorf("socket with email off = %d, want 101", status)
	}
}

// Every procedure that is neither public nor marked WhileHeld refuses a
// held caller, so one added later is refused until someone decides
// otherwise.
func TestE2ERequiredEmailRefusesEveryOtherProcedure(t *testing.T) {
	site := newHeldSite(t)
	names := make([]string, 0, len(app.Procedures))
	for procedure := range app.Procedures {
		names = append(names, procedure)
	}
	sort.Strings(names)
	walked := 0
	for _, procedure := range names {
		rule := app.Procedures[procedure]
		if rule.Public || rule.WhileHeld {
			continue
		}
		walked++
		answer := site.rpc(site.riley, strings.TrimPrefix(procedure, "/"), map[string]any{})
		if answer.code() != "failed_precondition" || answer.header.Get("Stoop-Email") != "required" {
			t.Errorf("%s served a held caller: %d %s", procedure, answer.status, answer.raw)
		}
	}
	if walked < 100 {
		t.Fatalf("walked only %d procedures", walked)
	}
}
