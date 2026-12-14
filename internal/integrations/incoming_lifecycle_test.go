package integrations

import (
	"context"
	"errors"
	"net/http"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	integrationsv1 "github.com/getstoop/stoop/gen/stoop/integrations/v1"
	"github.com/getstoop/stoop/internal/accesswire"
	"github.com/getstoop/stoop/internal/authctx"
)

func (f *fixture) hookRow(t *testing.T, id string) (disabled bool, reason string) {
	t.Helper()
	row, err := f.svc.q.GetIncomingWebhook(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return row.DisabledAt != nil, row.DisabledReason
}

func (f *fixture) rotate(t *testing.T, id string) string {
	t.Helper()
	res, err := f.svc.RotateSecret(f.admin, connect.NewRequest(&integrationsv1.RotateSecretRequest{Id: id}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Url
}

func TestDeletingTheHookOfAKickedBot(t *testing.T) {
	f := setup(t)
	kicked := f.create(t, "Grafana", true)
	if _, err := f.pool.Exec(context.Background(), `DELETE FROM space_members WHERE space_id = $1 AND user_id = $2`, f.space, kicked.Webhook.BotUserId); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.DeleteWebhook(f.admin, connect.NewRequest(&integrationsv1.DeleteWebhookRequest{Id: kicked.Webhook.Id})); err != nil {
		t.Errorf("deleting the hook of a kicked bot: %v", err)
	}
}

func TestSweepingAnOrphanedHookKeepsABotWithALiveHook(t *testing.T) {
	f := setup(t)
	other := uuid.NewString()
	if _, err := f.pool.Exec(context.Background(), `INSERT INTO channels (id, space_id, name, position) VALUES ($1, $2, 'alerts', 1)`, other, f.space); err != nil {
		t.Fatal(err)
	}
	f.spaces.channel[other] = f.space
	quiet := f.create(t, "Backups", false)
	loud, err := f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{
		ChannelId: other, Name: "Backups loud", BotUserId: quiet.Webhook.BotUserId, NotifyEntireChannel: true,
	}))
	if err != nil {
		t.Fatal(err)
	}
	bot := loud.Msg.Webhook.BotUserId
	if _, err := f.pool.Exec(context.Background(), `DELETE FROM channels WHERE id = $1`, other); err != nil {
		t.Fatal(err)
	}
	if n, err := f.svc.SweepOrphanHooks(context.Background()); err != nil || n != 1 {
		t.Fatalf("sweep = %d, %v", n, err)
	}
	if f.bots.bots[bot].DeactivatedAt != nil {
		t.Error("the sweep deactivated the bot")
	}
}

func TestRotatingKeepsAHookOff(t *testing.T) {
	f := setup(t)
	off := false

	// Turned off by an admin: a new token doesn't turn it back on.
	made := f.create(t, "Alertmanager", false)
	if _, err := f.svc.UpdateIncoming(f.admin, connect.NewRequest(&integrationsv1.UpdateIncomingRequest{Id: made.Webhook.Id, Enabled: &off})); err != nil {
		t.Fatal(err)
	}
	url := f.rotate(t, made.Webhook.Id)
	if disabled, reason := f.hookRow(t, made.Webhook.Id); !disabled || reason != "turned off by an admin" {
		t.Errorf("after rotating an admin-disabled hook: disabled=%v reason=%q", disabled, reason)
	}
	if status, _ := f.post(t, path(url), "text/plain", "hi"); status != http.StatusNotFound {
		t.Errorf("the rotated token of a disabled hook answered %d", status)
	}

	// Off because its bot left the space: rotating doesn't bring it back.
	left := f.create(t, "Prometheus", false)
	if _, err := f.svc.RemoveBotFromSpace(f.admin, connect.NewRequest(&integrationsv1.RemoveBotFromSpaceRequest{BotUserId: left.Webhook.BotUserId, SpaceId: f.space})); err != nil {
		t.Fatal(err)
	}
	f.rotate(t, left.Webhook.Id)
	if disabled, reason := f.hookRow(t, left.Webhook.Id); !disabled || reason != reasonBotRemoved {
		t.Errorf("after rotating a bot-removed hook: disabled=%v reason=%q", disabled, reason)
	}

	// Off only because its token was revoked: rotating is the remedy.
	revoked := f.create(t, "Healthchecks", true)
	if err := f.bots.RevokeCredential(context.Background(), f.credentialOf(t, revoked.Webhook.Id)); err != nil {
		t.Fatal(err)
	}
	url = f.rotate(t, revoked.Webhook.Id)
	if disabled, _ := f.hookRow(t, revoked.Webhook.Id); disabled {
		t.Error("rotating a hook whose token was revoked left it off")
	}
	if status, _ := f.post(t, path(url), "text/plain", "back"); status != http.StatusOK {
		t.Errorf("the new token answered %d", status)
	}
	// Its grant went with the token: post-only.
	if grants := f.bots.creds[f.credentialOf(t, revoked.Webhook.Id)].Grants; len(grants) != 1 {
		t.Errorf("grants after rotating a revoked hook = %v", grants)
	}
}

func (f *fixture) credentialOf(t *testing.T, hookID string) string {
	t.Helper()
	row, err := f.svc.q.GetIncomingWebhook(context.Background(), hookID)
	if err != nil || row.CredentialID == nil {
		t.Fatalf("hook credential: %v %v", row.CredentialID, err)
	}
	return *row.CredentialID
}

func TestAFailedCreateLeavesNothingBehind(t *testing.T) {
	f := setup(t)
	activeBots := func() int {
		count := 0
		for _, bot := range f.bots.bots {
			if bot.DeactivatedAt == nil {
				count++
			}
		}
		return count
	}
	// The token can't be minted.
	f.bots.failMint = errors.New("credentials store down")
	if _, err := f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{
		ChannelId: f.channel, Name: "Watchtower", NotifyEntireChannel: true,
	})); err == nil {
		t.Fatal("create succeeded with the mint failing")
	}
	f.bots.failMint = nil
	if activeBots() != 0 || len(f.bots.creds) != 0 {
		t.Errorf("after a failed mint: %d active bots, %d credentials", activeBots(), len(f.bots.creds))
	}

	// The hook row can't be written: its channel is unknown to the table.
	ghost := uuid.NewString()
	f.spaces.channel[ghost] = f.space
	if _, err := f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{
		ChannelId: ghost, Name: "Watchtower", NotifyEntireChannel: true,
	})); err == nil {
		t.Fatal("create succeeded with no channel row")
	}
	if activeBots() != 0 || len(f.bots.creds) != 0 {
		t.Errorf("after a failed insert: %d active bots, %d credentials", activeBots(), len(f.bots.creds))
	}

	// An existing bot the admin chose is left as it was.
	made, err := f.svc.CreateBot(f.admin, connect.NewRequest(&integrationsv1.CreateBotRequest{Username: "ntfy", DisplayName: "ntfy"}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.AddBotToSpace(f.admin, connect.NewRequest(&integrationsv1.AddBotToSpaceRequest{BotUserId: made.Msg.Bot.Id, SpaceId: f.space})); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{
		ChannelId: ghost, Name: "ntfy", BotUserId: made.Msg.Bot.Id, NotifyEntireChannel: true,
	})); err == nil {
		t.Fatal("create succeeded with no channel row")
	}
	if f.bots.bots[made.Msg.Bot.Id].DeactivatedAt != nil {
		t.Error("an existing bot was deactivated by a failed create")
	}
}

func TestRotatingWithAnUnreadableCredentialFails(t *testing.T) {
	f := setup(t)
	made := f.create(t, "UPS", true)
	f.bots.failCredentials = errors.New("credentials store down")
	if _, err := f.svc.RotateSecret(f.admin, connect.NewRequest(&integrationsv1.RotateSecretRequest{Id: made.Webhook.Id})); err == nil {
		t.Fatal("rotated without reading the old grant")
	}
	f.bots.failCredentials = nil
	if status, _ := f.post(t, path(made.Url), "text/plain", "still here"); status != http.StatusOK {
		t.Errorf("the old token after a refused rotation answered %d", status)
	}
	cred := f.bots.creds[f.credentialOf(t, made.Webhook.Id)]
	if len(cred.Grants) != 2 {
		t.Errorf("grants after a refused rotation = %v", cred.Grants)
	}
}

func TestACreateWithNoURLLeavesNothingBehind(t *testing.T) {
	f := setup(t)
	f.policy.failPublicURL = errors.New("settings unreadable")
	if _, err := f.svc.CreateIncoming(f.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{
		ChannelId: f.channel, Name: "Watchtower", NotifyEntireChannel: true,
	})); err == nil {
		t.Fatal("create succeeded without a URL")
	}
	for _, bot := range f.bots.bots {
		if bot.DeactivatedAt == nil {
			t.Errorf("bot %s left active", bot.Username)
		}
	}
	if hooks := f.countRows(t, `SELECT count(*) FROM incoming_webhooks`); hooks != 0 || len(f.bots.creds) != 0 {
		t.Errorf("left %d hooks and %d credentials", hooks, len(f.bots.creds))
	}
}

// A hook that can't be finished takes its bot back out of the private
// channel it was put in, unless another hook posts there as the same bot.
func TestFailedHookLeavesAChannelOnlyWhenNothingElseNeedsTheBot(t *testing.T) {
	fixture := setup(t)
	first, err := fixture.svc.CreateIncoming(fixture.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{
		ChannelId: fixture.channel, Name: "Backups",
	}))
	if err != nil {
		t.Fatal(err)
	}
	bot := first.Msg.Webhook.BotUserId
	fail := func(channelID string) {
		t.Helper()
		fixture.bots.failMint = errors.New("credentials store down")
		defer func() { fixture.bots.failMint = nil }()
		if _, err := fixture.svc.CreateIncoming(fixture.admin, connect.NewRequest(&integrationsv1.CreateIncomingRequest{
			ChannelId: channelID, Name: "Second", BotUserId: bot,
		})); err == nil {
			t.Fatal("create succeeded with the mint failing")
		}
	}
	// The failed request is what put the bot in the channel.
	fixture.spaces.joinsChannel = true

	// Another hook already posts there as this bot: it stays.
	fail(fixture.channel)
	if len(fixture.spaces.leftChannel) != 0 {
		t.Errorf("the bot was taken out of a channel another hook needs it in: %v", fixture.spaces.leftChannel)
	}

	// A channel where nothing else uses the bot: it is taken back out.
	other := uuid.NewString()
	if _, err := fixture.pool.Exec(context.Background(), `INSERT INTO channels (id, space_id, name) VALUES ($1, $2, 'other')`, other, fixture.space); err != nil {
		t.Fatal(err)
	}
	fixture.spaces.channel[other] = fixture.space
	fail(other)
	if len(fixture.spaces.leftChannel) != 1 || fixture.spaces.leftChannel[0] != bot {
		t.Errorf("the bot was not taken back out of the channel the failed hook put it in: %v", fixture.spaces.leftChannel)
	}

	// The bot was already there: nothing to undo.
	fixture.spaces.joinsChannel, fixture.spaces.leftChannel = false, nil
	fail(other)
	if len(fixture.spaces.leftChannel) != 0 {
		t.Errorf("a bot that was already in the channel was taken out: %v", fixture.spaces.leftChannel)
	}
}

// A bot and a token are made before their creator's name is read: a
// failed read leaves the name out and the call still answers, with the
// token's secret, which is shown nowhere else.
func TestCreatorLookupFailureDoesNotFailACreate(t *testing.T) {
	fixture := setup(t)
	fixture.bots.failPeople = errors.New("auth is down")
	made, err := fixture.svc.CreateBot(fixture.admin, connect.NewRequest(&integrationsv1.CreateBotRequest{Username: "uptime", DisplayName: "Uptime"}))
	if err != nil {
		t.Fatalf("CreateBot with the creator unreadable: %v", err)
	}
	if made.Msg.Bot.Id == "" || made.Msg.Bot.Creator != nil {
		t.Errorf("the bot = %+v, want it made, without a creator", made.Msg.Bot)
	}
	minted, err := fixture.svc.CreateBotToken(fixture.admin, connect.NewRequest(&integrationsv1.CreateBotTokenRequest{
		BotUserId: made.Msg.Bot.Id, Name: "probe", Permissions: accesswire.ToProto([]authctx.Action{authctx.MessagesPost}),
	}))
	if err != nil {
		t.Fatalf("CreateBotToken with the creator unreadable: %v", err)
	}
	if minted.Msg.Secret == "" || minted.Msg.Token.Creator != nil {
		t.Errorf("the token = %+v with secret %q, want its secret and no creator", minted.Msg.Token, minted.Msg.Secret)
	}

	fixture.bots.failPeople = nil
	again, err := fixture.svc.CreateBot(fixture.admin, connect.NewRequest(&integrationsv1.CreateBotRequest{Username: "second", DisplayName: "Second"}))
	if err != nil {
		t.Fatal(err)
	}
	if again.Msg.Bot.Creator.GetId() != authctx.UserID(fixture.admin) {
		t.Errorf("CreateBot with the creator readable: creator %+v", again.Msg.Bot.Creator)
	}
}
