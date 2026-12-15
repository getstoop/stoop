package integrations

import (
	"context"
	"errors"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	integrationsv1 "github.com/getstoop/stoop/gen/stoop/integrations/v1"
	"github.com/getstoop/stoop/internal/accesswire"
	"github.com/getstoop/stoop/internal/apierr/apierrtest"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

func TestBotTokens(t *testing.T) {
	fixture := setup(t)
	bot := fixture.spaceBot(t, "mirror").ID
	read := []accessv1.Permission{accessv1.Permission_PERMISSION_SPACE_READ, accessv1.Permission_PERMISSION_MESSAGES_READ}
	mint := func(ctx context.Context, name, spaceID string, perms ...accessv1.Permission) (*connect.Response[integrationsv1.CreateBotTokenResponse], error) {
		return fixture.svc.CreateBotToken(ctx, connect.NewRequest(&integrationsv1.CreateBotTokenRequest{BotUserId: bot, Name: name, SpaceId: spaceID, Permissions: perms}))
	}

	_, err := mint(fixture.member, "x", fixture.space, read...)
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member minted a bot token")
	_, err = fixture.svc.CreateBotToken(fixture.admin, connect.NewRequest(&integrationsv1.CreateBotTokenRequest{BotUserId: authctx.UserID(fixture.member), Name: "x", SpaceId: fixture.space, Permissions: read}))
	apierrtest.ExpectCode(t, err, connect.CodeNotFound, "a token for a person")
	_, err = mint(fixture.admin, "x", "", read...)
	apierrtest.ExpectCode(t, err, connect.CodeInvalidArgument, "a token with no space")
	elsewhere := uuid.NewString()
	if _, err := fixture.pool.Exec(context.Background(), `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Yard', $2)`, elsewhere, authctx.UserID(fixture.admin)); err != nil {
		t.Fatal(err)
	}
	_, err = mint(fixture.admin, "x", elsewhere, read...)
	apierrtest.ExpectCode(t, err, connect.CodeFailedPrecondition, "a token for a space the bot is not in")

	// Only space actions, never the owner's, each refused by name.
	for _, perm := range []accessv1.Permission{
		accessv1.Permission_PERMISSION_ACCOUNT_SECURITY, accessv1.Permission_PERMISSION_ACTIVITY_READ,
		accessv1.Permission_PERMISSION_INSTANCE_READ, accessv1.Permission_PERMISSION_SPACE_DELETE,
	} {
		_, err = mint(fixture.admin, "x", fixture.space, accessv1.Permission_PERMISSION_MESSAGES_READ, perm)
		apierrtest.ExpectCode(t, err, connect.CodeInvalidArgument, perm.String())
	}
	// Nothing past the caller's own permissions in the space.
	fixture.spaces.held = []authctx.Action{authctx.SpaceRead, authctx.MessagesRead}
	_, err = mint(fixture.admin, "x", fixture.space, accessv1.Permission_PERMISSION_MESSAGES_READ, accessv1.Permission_PERMISSION_MEMBERS_MANAGE)
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a permission the caller lacks")
	if err == nil || !strings.Contains(err.Error(), authctx.MembersManage.Describe()) {
		t.Errorf("the refusal does not name the permission: %v", err)
	}

	res, err := mint(fixture.admin, "mirror reader", fixture.space, read...)
	if err != nil {
		t.Fatal(err)
	}
	fixture.spaces.held = nil
	tok := res.Msg.Token
	if !strings.HasPrefix(res.Msg.Secret, "stp_bot_") || tok.BotUserId != bot || len(tok.Permissions) != 2 || tok.Hint == "" || tok.SpaceId != fixture.space {
		t.Errorf("token = %+v secret %q", tok, res.Msg.Secret)
	}
	bots, err := fixture.svc.ListBots(fixture.admin, connect.NewRequest(&integrationsv1.ListBotsRequest{}))
	if err != nil || len(bots.Msg.Bots) != 1 || len(bots.Msg.Bots[0].Tokens) != 1 || bots.Msg.Bots[0].Tokens[0].Id != tok.Id || bots.Msg.Bots[0].Tokens[0].SpaceId != fixture.space {
		t.Errorf("ListBots tokens: %v %+v", err, bots.Msg.Bots)
	}
	if strings.Contains(bots.Msg.String(), res.Msg.Secret) {
		t.Error("a listing carried the secret")
	}

	// Revoking: the token goes, and the bot stays active with nothing
	// left.
	_, err = fixture.svc.RevokeBotToken(fixture.member, connect.NewRequest(&integrationsv1.RevokeBotTokenRequest{TokenId: tok.Id}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member revoked")
	if _, err := fixture.svc.RevokeBotToken(fixture.admin, connect.NewRequest(&integrationsv1.RevokeBotTokenRequest{TokenId: tok.Id})); err != nil {
		t.Fatal(err)
	}
	_, err = fixture.svc.RevokeBotToken(fixture.admin, connect.NewRequest(&integrationsv1.RevokeBotTokenRequest{TokenId: tok.Id}))
	apierrtest.ExpectCode(t, err, connect.CodeNotFound, "revoking twice")
	if fixture.bots.bots[bot].DeactivatedAt != nil {
		t.Error("a bot with no credential left was deactivated")
	}
	if _, err := fixture.svc.DeactivateBot(fixture.admin, connect.NewRequest(&integrationsv1.DeactivateBotRequest{Id: bot})); err != nil {
		t.Fatal(err)
	}
	_, err = mint(fixture.admin, "x", fixture.space, read...)
	apierrtest.ExpectCode(t, err, connect.CodeFailedPrecondition, "a token for a deactivated bot")
}

// A token whose membership ended (its bot left, or the space went) is
// left with no bound, and is swept; one in place is kept.
func TestOrphanBotTokensAreSwept(t *testing.T) {
	fixture := setup(t)
	bot := fixture.spaceBot(t, "mirror").ID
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
	fixture := setup(t)
	res, err := fixture.svc.CreateBot(fixture.admin, connect.NewRequest(&integrationsv1.CreateBotRequest{
		Username: "hass", DisplayName: "Home Assistant", Bio: "  Says when the garage door is open.  ",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Bot.Bio != "Says when the garage door is open." {
		t.Errorf("bio = %q", res.Msg.Bot.Bio)
	}
	plain, err := fixture.svc.CreateBot(fixture.admin, connect.NewRequest(&integrationsv1.CreateBotRequest{Username: "quiet", DisplayName: "Quiet"}))
	if err != nil {
		t.Fatal(err)
	}
	if plain.Msg.Bot.Bio != "" {
		t.Errorf("no bio: %q", plain.Msg.Bot.Bio)
	}
}

func TestBotSpaces(t *testing.T) {
	fixture := setup(t)
	made, err := fixture.svc.CreateBot(fixture.admin, connect.NewRequest(&integrationsv1.CreateBotRequest{Username: "mirror", DisplayName: "Mirror"}))
	if err != nil {
		t.Fatal(err)
	}
	bot := made.Msg.Bot.Id
	add := &integrationsv1.AddBotToSpaceRequest{BotUserId: bot, SpaceId: fixture.space}

	// Instance admins only.
	_, err = fixture.svc.AddBotToSpace(fixture.member, connect.NewRequest(add))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member added a bot to a space")

	res, err := fixture.svc.AddBotToSpace(fixture.admin, connect.NewRequest(add))
	if err != nil {
		t.Fatal(err)
	}
	if got := res.Msg.Bot.SpaceIds; len(got) != 1 || got[0] != fixture.space {
		t.Errorf("space_ids after add = %v", got)
	}
	bots, err := fixture.svc.ListBots(fixture.admin, connect.NewRequest(&integrationsv1.ListBotsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	for _, listedBot := range bots.Msg.Bots {
		if listedBot.Id == bot && (len(listedBot.SpaceIds) != 1 || listedBot.SpaceIds[0] != fixture.space) {
			t.Errorf("ListBots space_ids = %v", listedBot.SpaceIds)
		}
	}

	out, err := fixture.svc.RemoveBotFromSpace(fixture.admin, connect.NewRequest(&integrationsv1.RemoveBotFromSpaceRequest{BotUserId: bot, SpaceId: fixture.space}))
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Msg.Bot.SpaceIds) != 0 {
		t.Errorf("space_ids after remove = %v", out.Msg.Bot.SpaceIds)
	}
	_, err = fixture.svc.RemoveBotFromSpace(fixture.admin, connect.NewRequest(&integrationsv1.RemoveBotFromSpaceRequest{BotUserId: bot, SpaceId: fixture.space}))
	apierrtest.ExpectCode(t, err, connect.CodeNotFound, "removing twice")
}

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
	if err := fixture.spaces.AddBotMember(context.Background(), fixture.space, made.Msg.Bot.Id); err != nil {
		t.Fatal(err)
	}
	minted, err := fixture.svc.CreateBotToken(fixture.admin, connect.NewRequest(&integrationsv1.CreateBotTokenRequest{
		BotUserId: made.Msg.Bot.Id, SpaceId: fixture.space, Name: "probe", Permissions: accesswire.ToProto([]authctx.Action{authctx.MessagesPost}),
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

// The handlers' own gates, behind the interceptor's: a member is refused
// the bots and the server-wide webhook list, and someone not in the
// space is refused its list.
func TestIntegrationsAreTheInstanceAdmins(t *testing.T) {
	fixture := setup(t)
	_, err := fixture.svc.ListBots(fixture.member, connect.NewRequest(&integrationsv1.ListBotsRequest{}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member listed bots")
	_, err = fixture.svc.CreateBot(fixture.member, connect.NewRequest(&integrationsv1.CreateBotRequest{Username: "mine", DisplayName: "Mine"}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member created a bot")
	_, err = fixture.svc.ListWebhooks(fixture.member, connect.NewRequest(&integrationsv1.ListWebhooksRequest{}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "a member listed the whole server")
	if _, err := fixture.svc.ListWebhooks(fixture.member, connect.NewRequest(&integrationsv1.ListWebhooksRequest{SpaceId: fixture.space})); err != nil {
		t.Errorf("a member listing their space: %v", err)
	}
	if _, err := fixture.svc.ListWebhooks(fixture.admin, connect.NewRequest(&integrationsv1.ListWebhooksRequest{})); err != nil {
		t.Errorf("an instance admin listing the whole server: %v", err)
	}
	strangerID := dbtest.NewUser(t, fixture.pool, "bea", "member")
	stranger := authctx.WithIdentity(context.Background(), authctx.Identity{UserID: strangerID, Role: authctx.RoleMember, Kind: authctx.KindPerson,
		Credential: authctx.Credential{ID: uuid.NewString(), Kind: authctx.CredentialSession}})
	_, err = fixture.svc.ListWebhooks(stranger, connect.NewRequest(&integrationsv1.ListWebhooksRequest{SpaceId: fixture.space}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "someone outside the space listed its hooks")
}
