package chat_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/events"
)

// A credential that reaches a space does not make its holder a member.
// The database ties a minted bot token to its bot's membership, so such a
// token can't be presented over HTTP; the handlers' own membership checks
// are asked here with the identity built directly: a bot token bound to
// the space, carrying what it needs, held by a bot that is not in it.
func TestABotTokenOfANonMemberReachesNothing(t *testing.T) {
	pool := dbtest.New(t)
	svc := chat.New(pool, events.NewInProcBus(), botDirectory{pool})
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	created, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID, general := created.Msg.Space.Id, created.Msg.DefaultChannel.Id
	bot := newBot(t, pool, "uptime")
	asBot := authctx.WithIdentity(context.Background(), authctx.Identity{
		UserID: bot, Role: authctx.RoleMember, Kind: authctx.KindBot,
		Credential: authctx.Credential{
			ID: uuid.NewString(), Kind: authctx.CredentialBotToken, Bounded: true, Spaces: []string{spaceID},
			Grants: []authctx.Action{authctx.SpaceRead, authctx.MessagesRead, authctx.MessagesPost},
		},
	})
	calls := map[string]func() error{
		"ListMessages": func() error {
			_, err := svc.ListMessages(asBot, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: general}))
			return err
		},
		"SendMessage": func() error {
			_, err := svc.SendMessage(asBot, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: general, Content: "hello"}))
			return err
		},
		"SearchMessages": func() error {
			_, err := svc.SearchMessages(asBot, connect.NewRequest(&chatv1.SearchMessagesRequest{Scope: &chatv1.SearchMessagesRequest_SpaceId{SpaceId: spaceID}, Query: "hello"}))
			return err
		},
		"ListMembers": func() error {
			_, err := svc.ListMembers(asBot, connect.NewRequest(&chatv1.ListMembersRequest{SpaceId: spaceID}))
			return err
		},
	}
	for name, call := range calls {
		if err := call(); code(err) != connect.CodePermissionDenied && code(err) != connect.CodeNotFound {
			t.Errorf("%s by a bot not in the space: %v", name, err)
		}
	}
	// The download and upload checks files asks of chat.
	if may, err := svc.MayReadSpace(asBot, spaceID); err != nil || may {
		t.Errorf("MayReadSpace = %v, %v", may, err)
	}
	if _, _, err := svc.ChannelSpaceToPostIn(asBot, bot, general); err == nil {
		t.Error("ChannelSpaceToPostIn let a bot not in the space post")
	}

	// In the space, the same identity does all of it.
	if err := svc.AddBotMember(context.Background(), spaceID, bot); err != nil {
		t.Fatal(err)
	}
	for name, call := range calls {
		if err := call(); err != nil {
			t.Errorf("%s by the bot in the space: %v", name, err)
		}
	}
	if may, err := svc.MayReadSpace(asBot, spaceID); err != nil || !may {
		t.Errorf("MayReadSpace in the space = %v, %v", may, err)
	}
}
