package chat_test

import (
	"context"
	"sync"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
)

// welcomeSpace is a space owned by ada with an invite to it.
type welcomeSpace struct {
	t       *testing.T
	svc     *chat.Service
	ada     context.Context
	spaceID string
	general string
	code    string
}

func newWelcomeSpace(t *testing.T, svc *chat.Service, ada context.Context) *welcomeSpace {
	t.Helper()
	sp, err := svc.CreateSpace(ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	invite, err := svc.CreateInvite(ada, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: sp.Msg.Space.Id}))
	if err != nil {
		t.Fatal(err)
	}
	return &welcomeSpace{t: t, svc: svc, ada: ada, spaceID: sp.Msg.Space.Id, general: sp.Msg.DefaultChannel.Id, code: invite.Msg.Invite.Code}
}

func (w *welcomeSpace) join(person context.Context) {
	w.t.Helper()
	if _, err := w.svc.JoinSpace(person, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: w.code})); err != nil {
		w.t.Fatal(err)
	}
}

func (w *welcomeSpace) channel(name string, kind chatv1.ChannelKind, private bool) string {
	w.t.Helper()
	created, err := w.svc.CreateChannel(w.ada, connect.NewRequest(&chatv1.CreateChannelRequest{
		SpaceId: w.spaceID, Name: name, Kind: kind, Private: private,
	}))
	if err != nil {
		w.t.Fatal(err)
	}
	return created.Msg.Channel.Id
}

func (w *welcomeSpace) update(req *chatv1.UpdateSpaceRequest) *chatv1.Space {
	w.t.Helper()
	req.SpaceId = w.spaceID
	res, err := w.svc.UpdateSpace(w.ada, connect.NewRequest(req))
	if err != nil {
		w.t.Fatal(err)
	}
	return res.Msg.Space
}

// welcomes are the welcome rows in a channel, by whom they greet.
func (w *welcomeSpace) welcomes(channelID string) []string {
	w.t.Helper()
	page, err := w.svc.ListMessages(w.ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID}))
	if err != nil {
		w.t.Fatal(err)
	}
	var greeted []string
	for _, message := range page.Msg.Messages {
		if message.GetEvent().GetMemberWelcomed() == nil {
			continue
		}
		if !message.Quiet {
			w.t.Errorf("welcome %s is not quiet", message.Id)
		}
		greeted = append(greeted, message.Author.GetId())
	}
	return greeted
}

func sameIDs(got []string, want ...string) bool {
	if len(got) != len(want) {
		return false
	}
	for index := range got {
		if got[index] != want[index] {
			return false
		}
	}
	return true
}

// Joining through an invite posts a quiet welcome in the landing
// channel, by the new member, published to the space after the join, and
// it marks nothing unread for anyone.
func TestWelcomeOnInviteJoin(t *testing.T) {
	pool, bus, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	space := newWelcomeSpace(t, svc, ada)
	if got, err := svc.GetSpace(ada, connect.NewRequest(&chatv1.GetSpaceRequest{SpaceId: space.spaceID})); err != nil || !got.Msg.Space.WelcomeNewMembers {
		t.Fatalf("a new space: welcome_new_members = %v (%v), want on", got.Msg.GetSpace().GetWelcomeNewMembers(), err)
	}

	sub := bus.Subscribe("space:" + space.spaceID)
	defer sub.Close()
	space.join(bea)
	if joined := nextEvent(t, sub).GetMemberJoined(); joined == nil {
		t.Fatal("first event is not MemberJoined")
	}
	created := nextEvent(t, sub).GetMessageCreated()
	if created.GetEvent().GetMemberWelcomed() == nil || created.Author.GetId() != authctx.UserID(bea) || created.ChannelId != space.general || !created.Quiet {
		t.Fatalf("published %v, want bea's quiet welcome in general", created)
	}
	if got := space.welcomes(space.general); !sameIDs(got, authctx.UserID(bea)) {
		t.Errorf("welcomes in general = %v, want bea's", got)
	}

	for name, reader := range map[string]context.Context{"ada": ada, "bea": bea} {
		channels, err := svc.ListChannels(reader, connect.NewRequest(&chatv1.ListChannelsRequest{SpaceId: space.spaceID}))
		if err != nil {
			t.Fatal(err)
		}
		for _, channel := range channels.Msg.Channels {
			if channel.UnreadCount != 0 {
				t.Errorf("%s: %s has %d unread, want 0", name, channel.Name, channel.UnreadCount)
			}
		}
		spaces, err := svc.ListSpaces(reader, connect.NewRequest(&chatv1.ListSpacesRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		for _, listed := range spaces.Msg.Spaces {
			if listed.HasUnread {
				t.Errorf("%s: space has unread after a welcome", name)
			}
		}
	}

	// Following the link again is not a second welcome.
	space.join(bea)
	if got := space.welcomes(space.general); len(got) != 1 {
		t.Errorf("after a second join: %d welcomes, want 1", len(got))
	}
}

// The welcome goes to the space's default channel when it has one, and
// otherwise to the first public text channel in the order the clients
// list them, passing over voice and private channels.
func TestWelcomeChannel(t *testing.T) {
	pool, _, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	cat := newUser(t, pool, "cat", authctx.RoleMember)
	space := newWelcomeSpace(t, svc, ada)
	lounge := space.channel("lounge", chatv1.ChannelKind_CHANNEL_KIND_TEXT, false)
	voice := space.channel("hangout", chatv1.ChannelKind_CHANNEL_KIND_VOICE, false)
	secret := space.channel("secret", chatv1.ChannelKind_CHANNEL_KIND_TEXT, true)

	space.update(&chatv1.UpdateSpaceRequest{DefaultChannelId: &lounge})
	space.join(bea)
	if got := space.welcomes(lounge); !sameIDs(got, authctx.UserID(bea)) {
		t.Errorf("welcomes in the default channel = %v, want bea's", got)
	}

	// No default: voice and private channels listed ahead of general are
	// passed over, and general, the first public text channel, has it.
	empty := ""
	space.update(&chatv1.UpdateSpaceRequest{DefaultChannelId: &empty})
	if _, err := svc.ReorderChannels(ada, connect.NewRequest(&chatv1.ReorderChannelsRequest{
		SpaceId: space.spaceID, ChannelIds: []string{voice, secret, space.general, lounge},
	})); err != nil {
		t.Fatal(err)
	}
	space.join(cat)
	if got := space.welcomes(space.general); !sameIDs(got, authctx.UserID(cat)) {
		t.Errorf("welcomes in general = %v, want cat's", got)
	}
	if got := space.welcomes(lounge); len(got) != 1 {
		t.Errorf("lounge has %d welcomes, want bea's alone", len(got))
	}
}

// An announcement channel takes the welcome too: the row is the
// server's, not something the member posted.
func TestWelcomeInAnnouncementChannel(t *testing.T) {
	pool, _, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	space := newWelcomeSpace(t, svc, ada)
	admins := chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_ADMINS
	if _, err := svc.UpdateChannel(ada, connect.NewRequest(&chatv1.UpdateChannelRequest{ChannelId: space.general, PostPolicy: &admins})); err != nil {
		t.Fatal(err)
	}
	space.join(bea)
	if got := space.welcomes(space.general); !sameIDs(got, authctx.UserID(bea)) {
		t.Errorf("welcomes = %v, want bea's", got)
	}
}

// The setting round-trips through UpdateSpace, reaches members in
// SpaceUpdated, and while it is off nobody is welcomed.
func TestWelcomeSwitch(t *testing.T) {
	pool, bus, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	cat := newUser(t, pool, "cat", authctx.RoleMember)
	space := newWelcomeSpace(t, svc, ada)

	sub := bus.Subscribe("space:" + space.spaceID)
	defer sub.Close()
	off := false
	if got := space.update(&chatv1.UpdateSpaceRequest{WelcomeNewMembers: &off}); got.WelcomeNewMembers {
		t.Error("UpdateSpace answered welcome_new_members on after turning it off")
	}
	if updated := nextEvent(t, sub).GetSpaceUpdated(); updated == nil || updated.Space.WelcomeNewMembers {
		t.Errorf("SpaceUpdated = %v, want welcome_new_members off", updated)
	}
	// A change to anything else leaves it as it is.
	name := "Front porch"
	if got := space.update(&chatv1.UpdateSpaceRequest{Name: &name}); got.WelcomeNewMembers {
		t.Error("renaming the space turned welcoming back on")
	}
	space.join(bea)
	if got := space.welcomes(space.general); len(got) != 0 {
		t.Errorf("welcomes while off = %v, want none", got)
	}

	on := true
	if got := space.update(&chatv1.UpdateSpaceRequest{WelcomeNewMembers: &on}); !got.WelcomeNewMembers {
		t.Error("UpdateSpace answered welcome_new_members off after turning it on")
	}
	space.join(cat)
	if got := space.welcomes(space.general); !sameIDs(got, authctx.UserID(cat)) {
		t.Errorf("welcomes once on again = %v, want cat's", got)
	}

	// Only those who manage the space change it.
	if _, err := svc.UpdateSpace(bea, connect.NewRequest(&chatv1.UpdateSpaceRequest{SpaceId: space.spaceID, WelcomeNewMembers: &off})); code(err) != connect.CodePermissionDenied {
		t.Errorf("a member turning it off: code = %v, want PermissionDenied", code(err))
	}
}

// The server admin's invite-free join welcomes nobody.
func TestNoWelcomeForInstanceAdminJoin(t *testing.T) {
	pool, _, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	operator := newUser(t, pool, "operator", authctx.RoleAdmin)
	space := newWelcomeSpace(t, svc, ada)
	if _, err := svc.JoinSpace(operator, connect.NewRequest(&chatv1.JoinSpaceRequest{SpaceId: space.spaceID})); err != nil {
		t.Fatal(err)
	}
	if got := space.welcomes(space.general); len(got) != 0 {
		t.Errorf("welcomes after the operator joined = %v, want none", got)
	}
}

// Signing up with an invite joins through the same path, and is welcomed.
func TestWelcomeOnRedeemInvite(t *testing.T) {
	pool, _, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	space := newWelcomeSpace(t, svc, ada)
	if _, err := svc.RedeemInvite(context.Background(), space.code, authctx.UserID(bea)); err != nil {
		t.Fatal(err)
	}
	if got := space.welcomes(space.general); !sameIDs(got, authctx.UserID(bea)) {
		t.Errorf("welcomes = %v, want bea's", got)
	}
}

// Several joins by the same person at once make one membership and one
// welcome: the one that finds the membership already there posts nothing.
func TestOneWelcomeForConcurrentJoins(t *testing.T) {
	pool, bus, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	space := newWelcomeSpace(t, svc, ada)
	sub := bus.Subscribe("space:" + space.spaceID)
	defer sub.Close()

	var group sync.WaitGroup
	errs := make([]error, 6)
	for index := range errs {
		group.Add(1)
		go func() {
			defer group.Done()
			_, errs[index] = svc.JoinSpace(bea, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: space.code}))
		}()
	}
	group.Wait()
	for _, err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if got := space.welcomes(space.general); !sameIDs(got, authctx.UserID(bea)) {
		t.Errorf("welcomes = %v, want one, bea's", got)
	}
	published := 0
	for {
		select {
		case ev := <-sub.Events():
			if _, ok := ev.Payload.(*realtimev1.ServerEvent_MessageCreated); ok {
				published++
			}
			continue
		default:
		}
		break
	}
	if published != 1 {
		t.Errorf("published %d messages, want the one welcome", published)
	}
}
