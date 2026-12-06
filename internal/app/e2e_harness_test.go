package app_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"google.golang.org/protobuf/proto"

	commonv1 "github.com/getstoop/stoop/gen/stoop/common/v1"
	"github.com/getstoop/stoop/internal/app"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The end-to-end harness: the whole binary, assembled by its own
// constructor against a throwaway database, served in-process, and driven
// with plain HTTP and JSON, the way curl would. Tests read as "mint an
// identity or a credential, make a request, assert what came back": the
// status, the Connect code, and the sentence a person would read.

type harness struct {
	t   *testing.T
	srv *httptest.Server
	// noContact leaves the server without a contact, for a test of the
	// rule that only the first account can be created until it has one.
	// Otherwise person() sets one as soon as there is an admin to do it.
	noContact  bool
	contactSet bool
}

// harnessContact is the contact person() gives the server.
const harnessContact = "admin@stoop.test"

// newHarness boots the binary on a fresh database; env is extra STOOP_*
// settings as key/value pairs, over the defaults a test needs.
func newHarness(t *testing.T, env ...string) *harness {
	t.Helper()
	return newHarnessOn(t, dbtest.NewURL(t), env...)
}

// newHarnessOn boots the binary on a database that may already hold an
// instance, the way a restart does.
func newHarnessOn(t *testing.T, databaseURL string, env ...string) *harness {
	t.Helper()
	defaults := []string{
		"STOOP_REGISTRATION", "open",
		"STOOP_AUTH_RATE_LIMIT", "0",
		"STOOP_ALLOWED_WS_ORIGINS", "*",
		// Deliveries wait for the dispatcher's poll.
		"STOOP_JOBS_POLL", "100ms",
	}
	cfg := app.LoadTestConfig(t, databaseURL, append(defaults, env...)...)
	application, err := app.New(context.Background(), cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(application.Handler())
	// The pipeline behind the handler (the job dispatcher, outgoing
	// deliveries) runs until the test ends, then the pool closes.
	bg, stop := context.WithCancel(context.Background())
	application.StartBackground(bg)
	t.Cleanup(func() {
		stop()
		srv.Close()
		application.Close()
	})
	return &harness{t: t, srv: srv}
}

// reply is what a request came back with.
type reply struct {
	status int
	header http.Header
	body   map[string]any
	raw    string
}

// code is the Connect error code, or "ok".
func (r reply) code() string {
	if errorCode, _ := r.body["code"].(string); errorCode != "" {
		return errorCode
	}
	return "ok"
}

func (r reply) message() string {
	text, _ := r.body["message"].(string)
	return text
}

// str reads a string at a dotted path in the body, "" when absent.
func (r reply) str(path string) string {
	var cur any = r.body
	for _, key := range strings.Split(path, ".") {
		object, ok := cur.(map[string]any)
		if !ok {
			return ""
		}
		cur = object[key]
	}
	text, _ := cur.(string)
	return text
}

// field is the request field a refusal names, from its FieldViolation
// detail (docs/architecture/contracts.md → Errors); "" when it names none.
func (r reply) field() string {
	for _, detail := range r.list("details") {
		object, _ := detail.(map[string]any)
		if object["type"] != "stoop.common.v1.FieldViolation" {
			continue
		}
		raw, _ := object["value"].(string)
		bin, err := base64.RawStdEncoding.DecodeString(strings.TrimRight(raw, "="))
		if err != nil {
			return ""
		}
		var violation commonv1.FieldViolation
		if proto.Unmarshal(bin, &violation) != nil {
			return ""
		}
		return violation.Field
	}
	return ""
}

// list reads an array at a dotted path in the body.
func (r reply) list(path string) []any {
	var cur any = r.body
	for _, key := range strings.Split(path, ".") {
		object, ok := cur.(map[string]any)
		if !ok {
			return nil
		}
		cur = object[key]
	}
	items, _ := cur.([]any)
	return items
}

// rpc calls one Connect procedure ("stoop.chat.v1.ChatService/SendMessage")
// as a bearer token; "" is anonymous.
func (h *harness) rpc(token, procedure string, req any) reply {
	h.t.Helper()
	body, err := json.Marshal(req)
	if err != nil {
		h.t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodPost, h.srv.URL+"/"+procedure, bytes.NewReader(body))
	if err != nil {
		h.t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	return h.do(request)
}

// post sends a raw body to a path, as an appliance would.
func (h *harness) post(path, contentType, body string, headers ...string) reply {
	h.t.Helper()
	url := path
	if strings.HasPrefix(path, "/") {
		url = h.srv.URL + path
	}
	request, err := http.NewRequest(http.MethodPost, url, strings.NewReader(body))
	if err != nil {
		h.t.Fatal(err)
	}
	request.Header.Set("Content-Type", contentType)
	for index := 0; index+1 < len(headers); index += 2 {
		request.Header.Set(headers[index], headers[index+1])
	}
	return h.do(request)
}

// get fetches a path as a bearer token, the way an <img> with a session
// would; "" is anonymous.
func (h *harness) get(token, path string) reply {
	h.t.Helper()
	request, err := http.NewRequest(http.MethodGet, h.srv.URL+path, nil)
	if err != nil {
		h.t.Fatal(err)
	}
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	return h.do(request)
}

func (h *harness) do(request *http.Request) reply {
	h.t.Helper()
	res, err := http.DefaultClient.Do(request)
	if err != nil {
		h.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	raw, _ := io.ReadAll(res.Body)
	out := reply{status: res.StatusCode, header: res.Header, raw: string(raw)}
	if json.Unmarshal(raw, &out.body) != nil {
		out.body = map[string]any{}
	}
	return out
}

// expect asserts the Connect code and, when given, that the message
// contains a phrase. "ok" means no error.
func (r reply) expect(t *testing.T, code string, contains ...string) reply {
	t.Helper()
	if r.code() != code {
		t.Errorf("want %s, got %s (%d): %s", code, r.code(), r.status, r.raw)
		return r
	}
	for _, phrase := range contains {
		if !strings.Contains(r.message(), phrase) {
			t.Errorf("want a message containing %q, got %q", phrase, r.message())
		}
	}
	return r
}

// expectStatus asserts a plain HTTP status, for the non-Connect surface.
func (r reply) expectStatus(t *testing.T, status int) reply {
	t.Helper()
	if r.status != status {
		t.Errorf("want HTTP %d, got %d: %s", status, r.status, r.raw)
	}
	return r
}

// ---- identities and credentials ----

const password = "correct horse battery"

// person registers an account and signs it in, returning the session
// token. The first person on the instance is its admin.
func (h *harness) person(name string) string {
	h.t.Helper()
	h.rpc("", "stoop.auth.v1.AuthService/Register", map[string]any{"username": name, "password": password}).expect(h.t, "ok")
	login := h.rpc("", "stoop.auth.v1.AuthService/Login", map[string]any{"username": name, "password": password}).expect(h.t, "ok")
	token := login.str("token")
	// The first person is the admin; nobody else can be created until the
	// server has a contact. On a database that already holds an instance
	// the caller is not an admin and the contact is already there.
	if !h.noContact && !h.contactSet {
		h.contactSet = true
		if h.rpc(token, "stoop.auth.v1.AuthService/GetMe", map[string]any{}).expect(h.t, "ok").str("user.role") == "INSTANCE_ROLE_ADMIN" {
			h.rpc(token, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{"instanceContact": harnessContact}).expect(h.t, "ok")
		}
	}
	return token
}

// userID is the id behind a session or token.
func (h *harness) userID(token string) string {
	h.t.Helper()
	return h.rpc(token, "stoop.auth.v1.AuthService/GetMe", map[string]any{}).expect(h.t, "ok").str("user.id")
}

// mention is the token that mentions a person, as the composer writes it.
func (h *harness) mention(token string) string {
	h.t.Helper()
	return "<@u:" + h.userID(token) + ":someone>"
}

// groupMention is the token that mentions a group.
func groupMention(groupID string) string {
	return "<@g:" + groupID + ":somegroup>"
}

// space creates a space as the caller and returns its id and the id of
// its default channel.
func (h *harness) space(token, name string) (spaceID, channelID string) {
	h.t.Helper()
	created := h.rpc(token, "stoop.chat.v1.ChatService/CreateSpace", map[string]any{"name": name}).expect(h.t, "ok")
	return created.str("space.id"), created.str("defaultChannel.id")
}

// invite mints an invite code for a space.
func (h *harness) invite(token, spaceID string) string {
	h.t.Helper()
	return h.rpc(token, "stoop.chat.v1.ChatService/CreateInvite", map[string]any{"spaceId": spaceID}).expect(h.t, "ok").str("invite.code")
}

// join redeems an invite as the caller.
func (h *harness) join(token, code string) {
	h.t.Helper()
	h.rpc(token, "stoop.chat.v1.ChatService/JoinSpace", map[string]any{"code": code}).expect(h.t, "ok")
}

// pat mints a personal token for the caller with the named permissions
// ("messages.read", …) and returns its secret.
func (h *harness) pat(session string, permissions ...string) string {
	h.t.Helper()
	return h.rpc(session, "stoop.auth.v1.AuthService/CreatePersonalToken", map[string]any{
		"name": "script", "permissions": perms(permissions), "expiresInDays": 30,
	}).expect(h.t, "ok").str("secret")
}

// bot creates a bot as the admin and returns its user id.
func (h *harness) bot(admin, username string) string {
	h.t.Helper()
	return h.rpc(admin, "stoop.integrations.v1.IntegrationService/CreateBot", map[string]any{
		"username": username, "displayName": strings.Title(username), //nolint:staticcheck // ASCII test names
	}).expect(h.t, "ok").str("bot.id")
}

func (h *harness) addBot(admin, botID, spaceID string) {
	h.t.Helper()
	h.rpc(admin, "stoop.integrations.v1.IntegrationService/AddBotToSpace", map[string]any{"botUserId": botID, "spaceId": spaceID}).expect(h.t, "ok")
}

func (h *harness) removeBot(admin, botID, spaceID string) {
	h.t.Helper()
	h.rpc(admin, "stoop.integrations.v1.IntegrationService/RemoveBotFromSpace", map[string]any{"botUserId": botID, "spaceId": spaceID}).expect(h.t, "ok")
}

// botToken mints a bearer token for a bot and returns its secret.
func (h *harness) botToken(admin, botID string, permissions ...string) string {
	h.t.Helper()
	return h.rpc(admin, "stoop.integrations.v1.IntegrationService/CreateBotToken", map[string]any{
		"botUserId": botID, "name": "probe", "permissions": perms(permissions),
	}).expect(h.t, "ok").str("secret")
}

// hook makes an incoming webhook for a bot in a channel and returns its
// id and the URL an appliance would post to.
func (h *harness) hook(admin, botID, channelID, name string) (id, url string) {
	h.t.Helper()
	created := h.rpc(admin, "stoop.integrations.v1.IntegrationService/CreateIncoming", map[string]any{
		"channelId": channelID, "name": name, "botUserId": botID,
	}).expect(h.t, "ok")
	url = created.str("url")
	if strings.HasPrefix(url, "/") {
		url = h.srv.URL + url
	}
	return created.str("webhook.id"), url
}

// perms turns "messages.read" into the wire's PERMISSION_MESSAGES_READ.
func perms(actions []string) []string {
	out := make([]string, len(actions))
	for index, action := range actions {
		out[index] = "PERMISSION_" + strings.ToUpper(strings.ReplaceAll(action, ".", "_"))
	}
	return out
}

// send posts a message as the caller.
func (h *harness) send(token, channelID, content string) reply {
	h.t.Helper()
	return h.rpc(token, "stoop.chat.v1.ChatService/SendMessage", map[string]any{"channelId": channelID, "content": content})
}

func (h *harness) list(token, channelID string) reply {
	h.t.Helper()
	return h.rpc(token, "stoop.chat.v1.ChatService/ListMessages", map[string]any{"channelId": channelID})
}

// spaceNames is what ListSpaces shows the caller.
func (h *harness) spaceNames(token string) []string {
	h.t.Helper()
	var out []string
	for _, space := range h.rpc(token, "stoop.chat.v1.ChatService/ListSpaces", map[string]any{}).expect(h.t, "ok").list("spaces") {
		if object, ok := space.(map[string]any); ok {
			out = append(out, fmt.Sprint(object["name"]))
		}
	}
	return out
}

// messages is a channel's history as the caller sees it, each message a
// map of its wire fields.
func (h *harness) messages(token, channelID string) []map[string]any {
	h.t.Helper()
	var out []map[string]any
	for _, message := range h.list(token, channelID).expect(h.t, "ok").list("messages") {
		if mm, ok := message.(map[string]any); ok {
			out = append(out, mm)
		}
	}
	return out
}

// message finds the one message in a channel whose content contains a
// phrase, or fails.
func (h *harness) message(token, channelID, contains string) map[string]any {
	h.t.Helper()
	for _, message := range h.messages(token, channelID) {
		if content, _ := message["content"].(string); strings.Contains(content, contains) {
			return message
		}
	}
	h.t.Fatalf("no message containing %q", contains)
	return nil
}
