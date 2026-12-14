package integrations

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	integrationsv1 "github.com/getstoop/stoop/gen/stoop/integrations/v1"
	"github.com/getstoop/stoop/internal/apierr/apierrtest"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/kv"
	"github.com/getstoop/stoop/internal/ratelimit"
)

// The ports, faked: auth and chat are other modules. Rows the hook
// tables reference are inserted directly.

type fakeBots struct {
	pool    *pgxpool.Pool
	tokens  map[string]authctx.Identity
	creds   map[string]Credential
	bots    map[string]Bot
	revoked []string
	// failMint and failCredentials, when set, are what those calls return.
	failMint, failCredentials error
	// failGet, when set, is what GetBot returns.
	failGet error
	// failPeople, when set, is what People returns.
	failPeople error
	// onGet, when set, runs at each GetBot.
	onGet func()
}

func newFakeBots(pool *pgxpool.Pool) *fakeBots {
	return &fakeBots{pool: pool, tokens: map[string]authctx.Identity{}, creds: map[string]Credential{}, bots: map[string]Bot{}}
}

func (f *fakeBots) CreateBot(ctx context.Context, username, displayName, createdBy string) (Bot, error) {
	for _, bot := range f.bots {
		if bot.Username == username {
			return Bot{}, connect.NewError(connect.CodeAlreadyExists, errors.New("username is taken"))
		}
	}
	id := uuid.NewString()
	if _, err := f.pool.Exec(ctx, `INSERT INTO users (id, username, display_name, role, kind, created_by) VALUES ($1, $2, $3, 'member', 'bot', $4)`, id, username, displayName, createdBy); err != nil {
		return Bot{}, err
	}
	bot := Bot{ID: id, Username: username, DisplayName: displayName, CreatedBy: createdBy}
	f.bots[id] = bot
	return bot, nil
}

func (f *fakeBots) GetBot(_ context.Context, id string) (Bot, error) {
	if f.onGet != nil {
		f.onGet()
	}
	if f.failGet != nil {
		return Bot{}, f.failGet
	}
	bot, ok := f.bots[id]
	if !ok {
		return Bot{}, connect.NewError(connect.CodeNotFound, errors.New("bot not found"))
	}
	return bot, nil
}

func (f *fakeBots) ListBots(context.Context) ([]Bot, error) {
	var out []Bot
	for _, bot := range f.bots {
		out = append(out, bot)
	}
	return out, nil
}

func (f *fakeBots) UpdateBot(_ context.Context, id string, username, displayName, bio *string) (Bot, error) {
	bot := f.bots[id]
	if username != nil {
		bot.Username = *username
	}
	if displayName != nil {
		bot.DisplayName = *displayName
	}
	if bio != nil {
		bot.Bio = *bio
	}
	f.bots[id] = bot
	return bot, nil
}

// DeactivateBot revokes everything the bot holds, as auth does.
func (f *fakeBots) DeactivateBot(ctx context.Context, id string) error {
	bot := f.bots[id]
	now := bot.CreatedAt
	bot.DeactivatedAt = &now
	f.bots[id] = bot
	for _, credential := range f.creds {
		if credential.HolderID == id {
			if err := f.RevokeCredential(ctx, credential.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

// MintCredential applies auth's grant rules: at least one, each grantable
// to the kind.
func (f *fakeBots) MintCredential(ctx context.Context, req MintRequest) (Credential, string, error) {
	if f.failMint != nil {
		return Credential{}, "", f.failMint
	}
	if len(req.Grants) == 0 {
		return Credential{}, "", connect.NewError(connect.CodeInvalidArgument, errors.New("choose at least one permission"))
	}
	for _, action := range req.Grants {
		if !action.GrantableTo(req.Kind) || !action.OnSpace() {
			return Credential{}, "", connect.NewError(connect.CodeInvalidArgument, errors.New("not grantable"))
		}
	}
	if bot := f.bots[req.HolderID]; bot.DeactivatedAt != nil {
		return Credential{}, "", connect.NewError(connect.CodeNotFound, errors.New("bot not found"))
	}
	id := uuid.NewString()
	if _, err := f.pool.Exec(ctx, `INSERT INTO credentials (id, holder_id, kind, token_hash, name, grants) VALUES ($1, $2, $3, $4, $5, '{}')`,
		id, req.HolderID, string(req.Kind), []byte(id), req.Name); err != nil {
		return Credential{}, "", err
	}
	credential := Credential{ID: id, HolderID: req.HolderID, Kind: req.Kind, Name: req.Name, Grants: req.Grants, Hint: id[len(id)-4:]}
	if req.ChannelID != "" {
		credential.ChannelIDs = []string{req.ChannelID}
	}
	if req.SpaceID != "" {
		credential.SpaceIDs = []string{req.SpaceID}
	}
	f.creds[id] = credential
	secret := "stp_" + string(req.Kind) + "_" + id
	f.tokens[secret] = authctx.Identity{
		UserID: req.HolderID, Role: authctx.RoleMember, Kind: authctx.KindBot,
		Credential: authctx.Credential{ID: id, Kind: req.Kind, Grants: req.Grants, Spaces: credential.SpaceIDs, Channels: credential.ChannelIDs},
	}
	return credential, secret, nil
}

func (f *fakeBots) ChangeCredentialGrants(_ context.Context, id string, add, remove []authctx.Action) error {
	credential := f.creds[id]
	kept := slices.DeleteFunc(slices.Clone(credential.Grants), func(action authctx.Action) bool {
		return slices.Contains(remove, action) || slices.Contains(add, action)
	})
	credential.Grants = append(kept, add...)
	f.creds[id] = credential
	return nil
}

func (f *fakeBots) RevokeCredential(ctx context.Context, id string) error {
	if _, ok := f.creds[id]; !ok {
		return connect.NewError(connect.CodeNotFound, errors.New("credential not found"))
	}
	delete(f.creds, id)
	for tok, ident := range f.tokens {
		if ident.Credential.ID == id {
			delete(f.tokens, tok)
		}
	}
	f.revoked = append(f.revoked, id)
	_, err := f.pool.Exec(ctx, `DELETE FROM credentials WHERE id = $1`, id)
	return err
}

// DeleteDeadTokens deletes the bot's tokens left with no space, as auth's
// does once a membership's end has taken their bound.
func (f *fakeBots) DeleteDeadTokens(ctx context.Context, botID string) error {
	_, err := f.deleteDeadTokens(ctx, botID)
	return err
}

func (f *fakeBots) SweepDeadTokens(ctx context.Context) (int, error) {
	return f.deleteDeadTokens(ctx, "")
}

// deleteDeadTokens is both: the bot's, or with "" every bot's.
func (f *fakeBots) deleteDeadTokens(ctx context.Context, botID string) (int, error) {
	deleted := 0
	for id, credential := range f.creds {
		if credential.Kind == authctx.CredentialBotToken && (botID == "" || credential.HolderID == botID) && len(credential.SpaceIDs) == 0 {
			if err := f.RevokeCredential(ctx, id); err != nil {
				return deleted, err
			}
			deleted++
		}
	}
	return deleted, nil
}

func (f *fakeBots) Credentials(_ context.Context, holderIDs, ids []string) ([]Credential, error) {
	if f.failCredentials != nil {
		return nil, f.failCredentials
	}
	var out []Credential
	for _, credential := range f.creds {
		if len(ids) > 0 && !contains(ids, credential.ID) {
			continue
		}
		if len(ids) == 0 && len(holderIDs) > 0 && !contains(holderIDs, credential.HolderID) {
			continue
		}
		out = append(out, credential)
	}
	return out, nil
}

// People reads the accounts from the database, as auth would.
func (f *fakeBots) People(ctx context.Context, ids []string) (map[string]Person, error) {
	if f.failPeople != nil {
		return nil, f.failPeople
	}
	rows, err := f.pool.Query(ctx, `SELECT id::text, username, display_name FROM users WHERE id = ANY($1::uuid[])`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Person{}
	for rows.Next() {
		person := Person{Kind: authctx.KindPerson}
		if err := rows.Scan(&person.ID, &person.Username, &person.DisplayName); err != nil {
			return nil, err
		}
		out[person.ID] = person
	}
	return out, rows.Err()
}

func (f *fakeBots) VerifyHookToken(_ context.Context, token string) (authctx.Identity, error) {
	id, ok := f.tokens[token]
	if !ok || id.Credential.Kind != authctx.CredentialIncomingHook {
		return authctx.Identity{}, errors.New("unknown")
	}
	return id, nil
}

func contains(list []string, want string) bool {
	for _, item := range list {
		if item == want {
			return true
		}
	}
	return false
}

type fakeSpaces struct {
	pool    *pgxpool.Pool
	channel map[string]string
	// joinsChannel is what AddBotToChannel answers: whether the call put
	// the bot into a private channel. leftChannel records each undo.
	joinsChannel bool
	leftChannel  []string
	// held, when set, is what HeldSpaceActions answers; unset, every
	// space action, as for a server admin.
	held []authctx.Action
}

func (f *fakeSpaces) ChannelSpace(_ context.Context, channelID string) (string, error) {
	sp, ok := f.channel[channelID]
	if !ok {
		return "", connect.NewError(connect.CodeNotFound, errors.New("channel not found"))
	}
	return sp, nil
}
func (f *fakeSpaces) SpaceName(context.Context, string) (string, error) { return "Porch", nil }
func (f *fakeSpaces) AddBotMember(ctx context.Context, spaceID, userID string) error {
	_, err := f.pool.Exec(ctx, `INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, 'bot', 'bot') ON CONFLICT DO NOTHING`, spaceID, userID)
	return err
}
func (f *fakeSpaces) AddBotToChannel(context.Context, string, string) (bool, error) {
	return f.joinsChannel, nil
}
func (f *fakeSpaces) RemoveBotFromChannel(_ context.Context, _, userID string) error {
	f.leftChannel = append(f.leftChannel, userID)
	return nil
}
func (f *fakeSpaces) RemoveBotMember(ctx context.Context, spaceID, userID string) error {
	tag, err := f.pool.Exec(ctx, `DELETE FROM space_members WHERE space_id = $1 AND user_id = $2`, spaceID, userID)
	if err == nil && tag.RowsAffected() == 0 {
		return connect.NewError(connect.CodeNotFound, errors.New("the bot is not a member of that space"))
	}
	return err
}
func (f *fakeSpaces) ListSpaceIDs(ctx context.Context, userID string) ([]string, error) {
	rows, err := f.pool.Query(ctx, `SELECT space_id FROM space_members WHERE user_id = $1 ORDER BY space_id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func (f *fakeSpaces) Member(_ context.Context, spaceID, userID string) (*chatv1.Member, error) {
	return &chatv1.Member{UserId: userID, Username: "member-" + userID[:4], Role: chatv1.SpaceRole_SPACE_ROLE_MEMBER}, nil
}
func (f *fakeSpaces) HeldSpaceActions(context.Context, string) ([]authctx.Action, error) {
	if f.held != nil {
		return f.held, nil
	}
	var all []authctx.Action
	for _, action := range authctx.AllActions() {
		if action.OnSpace() {
			all = append(all, action)
		}
	}
	return all, nil
}
func (f *fakeSpaces) MemberSince(ctx context.Context, userID, spaceID string) (time.Time, bool, error) {
	var joined time.Time
	err := f.pool.QueryRow(ctx, `SELECT joined_at FROM space_members WHERE space_id = $1 AND user_id = $2`, spaceID, userID).Scan(&joined)
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, false, nil
	}
	return joined, err == nil, err
}
func (f *fakeSpaces) IsSpaceMember(ctx context.Context, userID, spaceID string) (bool, error) {
	var ok bool
	err := f.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM space_members WHERE space_id = $1 AND user_id = $2)`, spaceID, userID).Scan(&ok)
	return ok, err
}

type posted struct {
	identity authctx.Identity
	req      PostRequest
}

type fakePoster struct {
	posts []posted
	fail  error
}

func (p *fakePoster) Post(ctx context.Context, req PostRequest) (string, error) {
	if p.fail != nil {
		return "", p.fail
	}
	id, _ := authctx.From(ctx)
	p.posts = append(p.posts, posted{id, req})
	return uuid.NewString(), nil
}

type fakePolicy struct {
	incoming, outgoing, private bool
	// failOutgoing and failPublicURL, when set, are what those reads return.
	failOutgoing, failPublicURL error
}

func (p *fakePolicy) WebhooksIncoming(context.Context) (bool, error) { return p.incoming, nil }
func (p *fakePolicy) WebhooksOutgoing(context.Context) (bool, error) {
	return p.outgoing, p.failOutgoing
}
func (p *fakePolicy) WebhooksAllowPrivateTargets(context.Context) (bool, error) {
	return p.private, nil
}
func (p *fakePolicy) PublicURL(context.Context) (string, error) {
	return "https://stoop.example.com", p.failPublicURL
}

func (f *fixture) post(t *testing.T, url, contentType, body string) (int, string) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, url, strings.NewReader(body))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	rec := httptest.NewRecorder()
	mux := http.NewServeMux()
	mux.Handle("POST /hooks/{token}", f.svc.HookHandler())
	mux.ServeHTTP(rec, req)
	responseBody, _ := io.ReadAll(rec.Result().Body)
	return rec.Code, strings.TrimSpace(string(responseBody))
}

// hookBot makes a bot in the fixture's space for a hook to post as.
func (f *fixture) hookBot(t *testing.T) string {
	t.Helper()
	bot, err := f.bots.CreateBot(context.Background(), "bot_"+strings.ReplaceAll(uuid.NewString()[:13], "-", "_"), "Hook bot", authctx.UserID(f.admin))
	if err != nil {
		t.Fatal(err)
	}
	if err := f.spaces.AddBotMember(context.Background(), f.space, bot.ID); err != nil {
		t.Fatal(err)
	}
	return bot.ID
}

// create makes a hook into the fixture's channel for a bot of its own.
func (f *fixture) create(t *testing.T, name string, notify bool) *integrationsv1.CreateIncomingResponse {
	t.Helper()
	res, err := f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{
		ChannelId: f.channel, Name: name, BotUserId: f.hookBot(t), NotifyEntireChannel: notify,
	}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func path(url string) string { return url[strings.Index(url, "/hooks/"):] }

func TestIncomingHookPosts(t *testing.T) {
	f := setup(t)
	made := f.create(t, "Uptime Kuma", false)
	if !strings.HasPrefix(made.Url, "https://stoop.example.com/hooks/stp_incoming_hook_") || made.Webhook.Hint == "" || !made.Webhook.Enabled {
		t.Fatalf("created %+v url %q", made.Webhook, made.Url)
	}
	// The hook posts as the bot it named, and made no bot of its own.
	if len(f.bots.bots) != 1 || f.bots.bots[made.Webhook.BotUserId].ID == "" {
		t.Errorf("bots after creating a hook = %+v, want the one it named", f.bots.bots)
	}

	status, body := f.post(t, path(made.Url), "text/plain", "disk is full")
	if status != http.StatusOK || body != "ok" {
		t.Fatalf("post: %d %q", status, body)
	}
	if len(f.poster.posts) != 1 {
		t.Fatalf("posts = %d", len(f.poster.posts))
	}
	post := f.poster.posts[0]
	if post.req.ChannelID != f.channel || post.req.Content != "disk is full" || post.identity.UserID != made.Webhook.BotUserId ||
		post.identity.Credential.Kind != authctx.CredentialIncomingHook || !post.identity.Credential.Reaches("", f.channel) {
		t.Errorf("posted %+v as %+v", post.req, post.identity)
	}

	// Vendor shapes, and the truncation.
	f.post(t, path(made.Url), "application/json", `{"content": "Sonarr grabbed a thing"}`)
	f.post(t, path(made.Url), "application/json", `{"text": "`+strings.Repeat("x", 5000)+`"}`)
	if len(f.poster.posts) != 3 || f.poster.posts[1].req.Content != "Sonarr grabbed a thing" || len([]rune(f.poster.posts[2].req.Content)) != 4000 {
		t.Errorf("adapted posts wrong: %d", len(f.poster.posts))
	}

	// Refusals an appliance can act on.
	if status, _ := f.post(t, path(made.Url), "application/json", `{"blocks": []}`); status != http.StatusBadRequest {
		t.Errorf("empty body: %d", status)
	}
	if status, _ := f.post(t, "/hooks/stp_hook_nope", "text/plain", "hi"); status != http.StatusNotFound {
		t.Errorf("unknown token: %d", status)
	}
	req := httptest.NewRequest(http.MethodPost, path(made.Url), strings.NewReader("looping"))
	req.Header.Set("User-Agent", userAgent)
	rec := httptest.NewRecorder()
	f.svc.HookHandler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Errorf("a Stoop delivery posted into a hook: %d", rec.Code)
	}
	f.poster.fail = connect.NewError(connect.CodePermissionDenied, errors.New("not a member of this space"))
	if status, _ := f.post(t, path(made.Url), "text/plain", "hi"); status != http.StatusForbidden {
		t.Errorf("kicked bot: %d", status)
	}
	f.poster.fail = nil
	f.policy.incoming = false
	if status, _ := f.post(t, path(made.Url), "text/plain", "hi"); status != http.StatusNotFound {
		t.Errorf("incoming off: %d", status)
	}
	f.policy.incoming = true

	// The per-hook limit.
	f.svc.UseHookThrottle(ratelimit.New(kv.NewMemory(nil), "hooks", 2, 2))
	f.post(t, path(made.Url), "text/plain", "one")
	f.post(t, path(made.Url), "text/plain", "two")
	if status, _ := f.post(t, path(made.Url), "text/plain", "three"); status != http.StatusTooManyRequests {
		t.Errorf("over the limit: %d", status)
	}
	f.svc.UseHookThrottle(nil)
	// A limiter that cannot answer refuses the post rather than waving it through.
	f.svc.UseHookThrottle(ratelimit.New(kv.Broken(errors.New("store down")), "hooks_broken", 2, 2))
	if status, _ := f.post(t, path(made.Url), "text/plain", "four"); status != http.StatusServiceUnavailable {
		t.Errorf("limiter down: %d", status)
	}
	f.svc.UseHookThrottle(nil)

	// Disabled, rotated, deleted.
	off := false
	if _, err := f.svc.UpdateIncoming(f.admin, connect.NewRequest(&integrationsv1.UpdateIncomingRequest{Id: made.Webhook.Id, Enabled: &off})); err != nil {
		t.Fatal(err)
	}
	if status, _ := f.post(t, path(made.Url), "text/plain", "hi"); status != http.StatusNotFound {
		t.Errorf("disabled hook: %d", status)
	}
	on := true
	if _, err := f.svc.UpdateIncoming(f.admin, connect.NewRequest(&integrationsv1.UpdateIncomingRequest{Id: made.Webhook.Id, Enabled: &on})); err != nil {
		t.Fatal(err)
	}
	rotated, err := f.svc.RotateSecret(f.admin, connect.NewRequest(&integrationsv1.RotateSecretRequest{Id: made.Webhook.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if status, _ := f.post(t, path(made.Url), "text/plain", "old"); status != http.StatusNotFound {
		t.Errorf("old token after rotation: %d", status)
	}
	if status, _ := f.post(t, path(rotated.Msg.Url), "text/plain", "new"); status != http.StatusOK {
		t.Errorf("new token after rotation: %d", status)
	}
	if _, err := f.svc.DeleteWebhook(f.admin, connect.NewRequest(&integrationsv1.DeleteWebhookRequest{Id: made.Webhook.Id})); err != nil {
		t.Fatal(err)
	}
	if status, _ := f.post(t, path(rotated.Msg.Url), "text/plain", "gone"); status != http.StatusNotFound {
		t.Errorf("deleted hook: %d", status)
	}
	if f.bots.bots[made.Webhook.BotUserId].DeactivatedAt != nil {
		t.Error("deleting a bot's last hook deactivated it")
	}
}

func TestIncomingHookAuthorisationAndListing(t *testing.T) {
	f := setup(t)
	_, err := f.svc.CreateIncoming(f.member, connect.NewRequest(&integrationsv1.CreateIncomingRequest{ChannelId: f.channel, Name: "x"}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member created a hook")
	narrow := authctx.WithIdentity(context.Background(), authctx.Identity{UserID: authctx.UserID(f.admin), Role: authctx.RoleAdmin,
		Credential: authctx.Credential{Kind: authctx.CredentialPersonalToken, Grants: []authctx.Action{authctx.InstanceRead}}})
	_, err = f.svc.CreateIncoming(narrow, connect.NewRequest(&integrationsv1.CreateIncomingRequest{ChannelId: f.channel, Name: "x"}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "an admin's narrow token created a hook")

	made := f.create(t, "UPS", true)
	perms := made.Webhook.Permissions
	if len(perms) != 2 {
		t.Errorf("permissions = %v", perms)
	}
	no := false
	quieted, err := f.svc.UpdateIncoming(f.admin, connect.NewRequest(&integrationsv1.UpdateIncomingRequest{Id: made.Webhook.Id, NotifyEntireChannel: &no}))
	if err != nil {
		t.Fatal(err)
	}
	if len(quieted.Msg.Webhook.Permissions) != 1 {
		t.Errorf("permissions after unticking = %v", quieted.Msg.Webhook.Permissions)
	}

	// Members see the space's list without secrets; the server-wide list
	// is the admin's.
	list, err := f.svc.ListWebhooks(f.member, connect.NewRequest(&integrationsv1.ListWebhooksRequest{SpaceId: f.space}))
	if err != nil {
		t.Fatal(err)
	}
	if len(list.Msg.Incoming) != 1 || list.Msg.Incoming[0].Name != "UPS" || len(list.Msg.Incoming[0].Hint) != 4 {
		t.Errorf("member list = %+v", list.Msg.Incoming)
	}
	if strings.Contains(list.Msg.String(), "stp_incoming_hook_") {
		t.Error("a listing carried a token")
	}
	_, err = f.svc.ListWebhooks(f.member, connect.NewRequest(&integrationsv1.ListWebhooksRequest{}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member listed the whole server")
	all, err := f.svc.ListWebhooks(f.admin, connect.NewRequest(&integrationsv1.ListWebhooksRequest{}))
	if err != nil || len(all.Msg.Incoming) != 1 {
		t.Errorf("server-wide list: %v %+v", err, all)
	}

	// A second hook on the same bot; deleting one keeps the bot.
	second, err := f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{
		ChannelId: f.channel, Name: "UPS again", BotUserId: made.Webhook.BotUserId,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if second.Msg.Webhook.BotUserId != made.Webhook.BotUserId {
		t.Error("attaching to an existing bot made a new one")
	}
	if _, err := f.svc.DeleteWebhook(f.admin, connect.NewRequest(&integrationsv1.DeleteWebhookRequest{Id: second.Msg.Webhook.Id})); err != nil {
		t.Fatal(err)
	}
	if f.bots.bots[made.Webhook.BotUserId].DeactivatedAt != nil {
		t.Error("a bot with a credential left was deactivated")
	}

	bots, err := f.svc.ListBots(f.admin, connect.NewRequest(&integrationsv1.ListBotsRequest{}))
	if err != nil || len(bots.Msg.Bots) != 1 || bots.Msg.Bots[0].Id != made.Webhook.BotUserId {
		t.Errorf("ListBots: %v %+v", err, bots)
	}
	_, err = f.svc.ListBots(f.member, connect.NewRequest(&integrationsv1.ListBotsRequest{}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member listed bots")
}

func TestOrphanedHookCredentialsAreSwept(t *testing.T) {
	f := setup(t)
	first := f.create(t, "Stays", false)
	other := uuid.NewString()
	if _, err := f.bots.pool.Exec(context.Background(), `INSERT INTO channels (id, space_id, name, position) VALUES ($1, $2, 'other', 1)`, other, f.space); err != nil {
		t.Fatal(err)
	}
	f.spaces.channel[other] = f.space
	second, err := f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{ChannelId: other, Name: "Goes", BotUserId: first.Webhook.BotUserId}))
	if err != nil {
		t.Fatal(err)
	}
	third := f.create(t, "Alone", false)

	// Nothing to sweep while every hook is in place.
	if swept, err := f.svc.SweepOrphanHooks(context.Background()); err != nil || swept != 0 {
		t.Fatalf("sweep on a clean table: %d, %v", swept, err)
	}
	// Deleting the channel cascades the hook row; the credential lingers
	// until the sweep.
	if _, err := f.bots.pool.Exec(context.Background(), `DELETE FROM channels WHERE id = $1`, other); err != nil {
		t.Fatal(err)
	}
	if status, _ := f.post(t, path(second.Msg.Url), "text/plain", "orphan"); status != http.StatusNotFound {
		t.Errorf("orphaned hook answered %d", status)
	}
	if swept, err := f.svc.SweepOrphanHooks(context.Background()); err != nil || swept != 1 {
		t.Fatalf("sweep = %d, %v", swept, err)
	}
	if len(f.bots.revoked) != 1 || f.bots.bots[first.Webhook.BotUserId].DeactivatedAt != nil {
		t.Errorf("revoked %v; bot with a live hook left deactivated=%v", f.bots.revoked, f.bots.bots[first.Webhook.BotUserId].DeactivatedAt)
	}
	if status, _ := f.post(t, path(first.Url), "text/plain", "still here"); status != http.StatusOK {
		t.Errorf("the surviving hook answered %d", status)
	}
	// A space delete orphans a bot's only hook: the bot stays, idle.
	if _, err := f.bots.pool.Exec(context.Background(), `DELETE FROM incoming_webhooks WHERE id = $1`, third.Webhook.Id); err != nil {
		t.Fatal(err)
	}
	if swept, err := f.svc.SweepOrphanHooks(context.Background()); err != nil || swept != 1 {
		t.Fatalf("second sweep = %d, %v", swept, err)
	}
	if f.bots.bots[third.Webhook.BotUserId].DeactivatedAt != nil {
		t.Error("a bot whose only hook was orphaned was deactivated")
	}
}

func TestHooksOfADeactivatedBot(t *testing.T) {
	f := setup(t)
	made := f.create(t, "Doomed", false)
	if _, err := f.svc.DeactivateBot(f.admin, connect.NewRequest(&integrationsv1.DeactivateBotRequest{Id: made.Webhook.BotUserId})); err != nil {
		t.Fatal(err)
	}
	_, err := f.svc.RotateSecret(f.admin, connect.NewRequest(&integrationsv1.RotateSecretRequest{Id: made.Webhook.Id}))
	apierrtest.ExpectCode(t, err, connect.CodeFailedPrecondition, "rotate on a deactivated bot")
	on := true
	_, err = f.svc.UpdateIncoming(f.admin, connect.NewRequest(&integrationsv1.UpdateIncomingRequest{Id: made.Webhook.Id, Enabled: &on}))
	apierrtest.ExpectCode(t, err, connect.CodeFailedPrecondition, "re-enable on a deactivated bot")
	if _, err := f.svc.DeleteWebhook(f.admin, connect.NewRequest(&integrationsv1.DeleteWebhookRequest{Id: made.Webhook.Id})); err != nil {
		t.Errorf("deleting the hook of a deactivated bot: %v", err)
	}
}

func TestBotTokens(t *testing.T) {
	f := setup(t)
	made := f.create(t, "Mirror", false)
	bot := made.Webhook.BotUserId
	read := []accessv1.Permission{accessv1.Permission_PERMISSION_SPACE_READ, accessv1.Permission_PERMISSION_MESSAGES_READ}
	mint := func(ctx context.Context, name, spaceID string, perms ...accessv1.Permission) (*connect.Response[integrationsv1.CreateBotTokenResponse], error) {
		return f.svc.CreateBotToken(ctx, connect.NewRequest(&integrationsv1.CreateBotTokenRequest{BotUserId: bot, Name: name, SpaceId: spaceID, Permissions: perms}))
	}

	_, err := mint(f.member, "x", f.space, read...)
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member minted a bot token")
	_, err = f.svc.CreateBotToken(f.admin, connect.NewRequest(&integrationsv1.CreateBotTokenRequest{BotUserId: authctx.UserID(f.member), Name: "x", SpaceId: f.space, Permissions: read}))
	apierrtest.ExpectCode(t, err, connect.CodeNotFound, "a token for a person")
	_, err = mint(f.admin, "x", "", read...)
	apierrtest.ExpectCode(t, err, connect.CodeInvalidArgument, "a token with no space")
	elsewhere := uuid.NewString()
	if _, err := f.pool.Exec(context.Background(), `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Yard', $2)`, elsewhere, authctx.UserID(f.admin)); err != nil {
		t.Fatal(err)
	}
	_, err = mint(f.admin, "x", elsewhere, read...)
	apierrtest.ExpectCode(t, err, connect.CodeFailedPrecondition, "a token for a space the bot is not in")

	// Only space actions, never the owner's, each refused by name.
	for _, perm := range []accessv1.Permission{
		accessv1.Permission_PERMISSION_ACCOUNT_SECURITY, accessv1.Permission_PERMISSION_ACTIVITY_READ,
		accessv1.Permission_PERMISSION_INSTANCE_READ, accessv1.Permission_PERMISSION_SPACE_DELETE,
	} {
		_, err = mint(f.admin, "x", f.space, accessv1.Permission_PERMISSION_MESSAGES_READ, perm)
		apierrtest.ExpectCode(t, err, connect.CodeInvalidArgument, perm.String())
	}
	// Nothing past the caller's own permissions in the space.
	f.spaces.held = []authctx.Action{authctx.SpaceRead, authctx.MessagesRead}
	_, err = mint(f.admin, "x", f.space, accessv1.Permission_PERMISSION_MESSAGES_READ, accessv1.Permission_PERMISSION_MEMBERS_MANAGE)
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a permission the caller lacks")
	if err == nil || !strings.Contains(err.Error(), authctx.MembersManage.Describe()) {
		t.Errorf("the refusal does not name the permission: %v", err)
	}

	res, err := mint(f.admin, "mirror reader", f.space, read...)
	if err != nil {
		t.Fatal(err)
	}
	f.spaces.held = nil
	tok := res.Msg.Token
	if !strings.HasPrefix(res.Msg.Secret, "stp_bot_token_") || tok.BotUserId != bot || len(tok.Permissions) != 2 || tok.Hint == "" || tok.SpaceId != f.space {
		t.Errorf("token = %+v secret %q", tok, res.Msg.Secret)
	}
	bots, err := f.svc.ListBots(f.admin, connect.NewRequest(&integrationsv1.ListBotsRequest{}))
	if err != nil || len(bots.Msg.Bots) != 1 || len(bots.Msg.Bots[0].Tokens) != 1 || bots.Msg.Bots[0].Tokens[0].Id != tok.Id || bots.Msg.Bots[0].Tokens[0].SpaceId != f.space {
		t.Errorf("ListBots tokens: %v %+v", err, bots.Msg.Bots)
	}
	if strings.Contains(bots.Msg.String(), res.Msg.Secret) {
		t.Error("a listing carried the secret")
	}

	// Revoking: the hook credential is not a token; the token goes. The
	// bot stays active whatever it has left, nothing included.
	_, err = f.svc.RevokeBotToken(f.admin, connect.NewRequest(&integrationsv1.RevokeBotTokenRequest{TokenId: made.Webhook.Id}))
	apierrtest.ExpectCode(t, err, connect.CodeNotFound, "revoking a hook id as a token")
	_, err = f.svc.RevokeBotToken(f.member, connect.NewRequest(&integrationsv1.RevokeBotTokenRequest{TokenId: tok.Id}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member revoked")
	if _, err := f.svc.RevokeBotToken(f.admin, connect.NewRequest(&integrationsv1.RevokeBotTokenRequest{TokenId: tok.Id})); err != nil {
		t.Fatal(err)
	}
	_, err = f.svc.RevokeBotToken(f.admin, connect.NewRequest(&integrationsv1.RevokeBotTokenRequest{TokenId: tok.Id}))
	apierrtest.ExpectCode(t, err, connect.CodeNotFound, "revoking twice")
	res, err = mint(f.admin, "again", f.space, read...)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.DeleteWebhook(f.admin, connect.NewRequest(&integrationsv1.DeleteWebhookRequest{Id: made.Webhook.Id})); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.RevokeBotToken(f.admin, connect.NewRequest(&integrationsv1.RevokeBotTokenRequest{TokenId: res.Msg.Token.Id})); err != nil {
		t.Fatal(err)
	}
	if f.bots.bots[bot].DeactivatedAt != nil {
		t.Error("a bot with no credential left was deactivated")
	}
	if _, err := f.svc.DeactivateBot(f.admin, connect.NewRequest(&integrationsv1.DeactivateBotRequest{Id: bot})); err != nil {
		t.Fatal(err)
	}
	_, err = mint(f.admin, "x", f.space, read...)
	apierrtest.ExpectCode(t, err, connect.CodeFailedPrecondition, "a token for a deactivated bot")
}

// A token whose membership ended (its bot left, or the space went) is
// left with no bound, and is swept; one in place is kept.
func TestOrphanBotTokensAreSwept(t *testing.T) {
	fixture := setup(t)
	made := fixture.create(t, "Mirror", false)
	bot := made.Webhook.BotUserId
	other := uuid.NewString()
	if _, err := fixture.pool.Exec(context.Background(), `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Yard', $2)`, other, authctx.UserID(fixture.admin)); err != nil {
		t.Fatal(err)
	}
	if err := fixture.spaces.AddBotMember(context.Background(), other, bot); err != nil {
		t.Fatal(err)
	}
	mint := func(spaceID string) string {
		res, err := fixture.svc.CreateBotToken(fixture.admin, connect.NewRequest(&integrationsv1.CreateBotTokenRequest{
			BotUserId: bot, Name: "reader", SpaceId: spaceID, Permissions: []accessv1.Permission{accessv1.Permission_PERMISSION_MESSAGES_READ},
		}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Token.Id
	}
	kept, left := mint(fixture.space), mint(other)
	if swept, err := fixture.svc.SweepOrphanBotTokens(context.Background()); err != nil || swept != 0 {
		t.Fatalf("sweep on a clean table: %d, %v", swept, err)
	}
	// The bot leaves the other space: the database's cascade takes the
	// token's bound, which the fake does by hand, and no clean-up ran.
	if err := fixture.spaces.RemoveBotMember(context.Background(), other, bot); err != nil {
		t.Fatal(err)
	}
	gone := fixture.bots.creds[left]
	gone.SpaceIDs = nil
	fixture.bots.creds[left] = gone
	if swept, err := fixture.svc.SweepOrphanBotTokens(context.Background()); err != nil || swept != 1 {
		t.Fatalf("sweep = %d, %v", swept, err)
	}
	if _, ok := fixture.bots.creds[left]; ok {
		t.Error("the token for the space the bot left survived the sweep")
	}
	if _, ok := fixture.bots.creds[kept]; !ok {
		t.Error("the sweep took a token in place")
	}
	// No bound left at all, as a deleted space leaves one.
	cred := fixture.bots.creds[kept]
	cred.SpaceIDs = nil
	fixture.bots.creds[kept] = cred
	if swept, err := fixture.svc.SweepOrphanBotTokens(context.Background()); err != nil || swept != 1 {
		t.Fatalf("sweep of a token with no bound = %d, %v", swept, err)
	}
	if fixture.bots.bots[bot].DeactivatedAt != nil {
		t.Error("the sweep deactivated the bot")
	}
}

func TestCreateBotWithBio(t *testing.T) {
	f := setup(t)
	res, err := f.svc.CreateBot(f.admin, connect.NewRequest(&integrationsv1.CreateBotRequest{
		Username: "hass", DisplayName: "Home Assistant", Bio: "  Says when the garage door is open.  ",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Bot.Bio != "Says when the garage door is open." {
		t.Errorf("bio = %q", res.Msg.Bot.Bio)
	}
	plain, err := f.svc.CreateBot(f.admin, connect.NewRequest(&integrationsv1.CreateBotRequest{Username: "quiet", DisplayName: "Quiet"}))
	if err != nil {
		t.Fatal(err)
	}
	if plain.Msg.Bot.Bio != "" {
		t.Errorf("no bio: %q", plain.Msg.Bot.Bio)
	}
}

func TestBotSpaces(t *testing.T) {
	f := setup(t)
	made, err := f.svc.CreateBot(f.admin, connect.NewRequest(&integrationsv1.CreateBotRequest{Username: "mirror", DisplayName: "Mirror"}))
	if err != nil {
		t.Fatal(err)
	}
	bot := made.Msg.Bot.Id
	add := &integrationsv1.AddBotToSpaceRequest{BotUserId: bot, SpaceId: f.space}

	// Instance admins only; a hook for a bot outside the space is refused.
	_, err = f.svc.AddBotToSpace(f.member, connect.NewRequest(add))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member added a bot to a space")
	_, err = f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{ChannelId: f.channel, Name: "alerts", BotUserId: bot}))
	apierrtest.ExpectCode(t, err, connect.CodeFailedPrecondition, "a hook widened a bot into a space")

	res, err := f.svc.AddBotToSpace(f.admin, connect.NewRequest(add))
	if err != nil {
		t.Fatal(err)
	}
	if got := res.Msg.Bot.SpaceIds; len(got) != 1 || got[0] != f.space {
		t.Errorf("space_ids after add = %v", got)
	}
	if _, err := f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{ChannelId: f.channel, Name: "alerts", BotUserId: bot})); err != nil {
		t.Errorf("a hook for a member bot: %v", err)
	}
	bots, err := f.svc.ListBots(f.admin, connect.NewRequest(&integrationsv1.ListBotsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	for _, listedBot := range bots.Msg.Bots {
		if listedBot.Id == bot && (len(listedBot.SpaceIds) != 1 || listedBot.SpaceIds[0] != f.space) {
			t.Errorf("ListBots space_ids = %v", listedBot.SpaceIds)
		}
	}

	out, err := f.svc.RemoveBotFromSpace(f.admin, connect.NewRequest(&integrationsv1.RemoveBotFromSpaceRequest{BotUserId: bot, SpaceId: f.space}))
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Msg.Bot.SpaceIds) != 0 {
		t.Errorf("space_ids after remove = %v", out.Msg.Bot.SpaceIds)
	}
	_, err = f.svc.RemoveBotFromSpace(f.admin, connect.NewRequest(&integrationsv1.RemoveBotFromSpaceRequest{BotUserId: bot, SpaceId: f.space}))
	apierrtest.ExpectCode(t, err, connect.CodeNotFound, "removing twice")
}

func TestRemovedBotHooks(t *testing.T) {
	f := setup(t)
	made := f.create(t, "Alerts", false)
	bot, hookID := made.Webhook.BotUserId, made.Webhook.Id
	url := path(made.Url)
	on := true
	listed := func() *integrationsv1.IncomingWebhook {
		t.Helper()
		res, err := f.svc.ListWebhooks(f.admin, connect.NewRequest(&integrationsv1.ListWebhooksRequest{SpaceId: f.space}))
		if err != nil {
			t.Fatal(err)
		}
		for _, hook := range res.Msg.Incoming {
			if hook.Id == hookID {
				return hook
			}
		}
		t.Fatal("hook not listed")
		return nil
	}

	// Removing the bot from the space turns its hook off, with a reason,
	// and posts stop; turning it on is refused until the bot is back.
	if _, err := f.svc.RemoveBotFromSpace(f.admin, connect.NewRequest(&integrationsv1.RemoveBotFromSpaceRequest{BotUserId: bot, SpaceId: f.space})); err != nil {
		t.Fatal(err)
	}
	if hook := listed(); hook.Enabled || hook.DisabledReason != "the bot was removed from this space" {
		t.Errorf("after removal: enabled=%v reason=%q", hook.Enabled, hook.DisabledReason)
	}
	if code, _ := f.post(t, url, "text/plain", "hi"); code != http.StatusNotFound {
		t.Errorf("a disabled hook answered %d", code)
	}
	_, err := f.svc.UpdateIncoming(f.admin, connect.NewRequest(&integrationsv1.UpdateIncomingRequest{Id: hookID, Enabled: &on}))
	apierrtest.ExpectCode(t, err, connect.CodeFailedPrecondition, "turned on while the bot is out")
	if _, err := f.svc.AddBotToSpace(f.admin, connect.NewRequest(&integrationsv1.AddBotToSpaceRequest{BotUserId: bot, SpaceId: f.space})); err != nil {
		t.Fatal(err)
	}
	if hook := listed(); hook.Enabled {
		t.Error("adding the bot back silently re-enabled the hook")
	}
	if _, err := f.svc.UpdateIncoming(f.admin, connect.NewRequest(&integrationsv1.UpdateIncomingRequest{Id: hookID, Enabled: &on})); err != nil {
		t.Fatal(err)
	}
	if hook := listed(); !hook.Enabled {
		t.Error("hook not back on")
	}

	// A kick doesn't pass through this module: the list still reads the
	// hook as off at once, and the sweep makes the row agree.
	if _, err := f.pool.Exec(context.Background(), `DELETE FROM space_members WHERE space_id = $1 AND user_id = $2`, f.space, bot); err != nil {
		t.Fatal(err)
	}
	if hook := listed(); hook.Enabled || hook.DisabledReason != "the bot was removed from this space" {
		t.Errorf("after a kick: enabled=%v reason=%q", hook.Enabled, hook.DisabledReason)
	}
	row, err := f.svc.q.GetIncomingWebhook(context.Background(), hookID)
	if err != nil || row.DisabledAt != nil {
		t.Errorf("row disabled before the sweep: %v %v", row.DisabledAt, err)
	}
	if swept, err := f.svc.SweepRemovedBotHooks(context.Background()); err != nil || swept != 1 {
		t.Errorf("sweep = %d, %v", swept, err)
	}
	if row, err := f.svc.q.GetIncomingWebhook(context.Background(), hookID); err != nil || row.DisabledAt == nil || row.DisabledReason != "the bot was removed from this space" {
		t.Errorf("row after sweep: %+v %v", row, err)
	}
	if swept, _ := f.svc.SweepRemovedBotHooks(context.Background()); swept != 0 {
		t.Errorf("second sweep changed %d rows", swept)
	}
}
