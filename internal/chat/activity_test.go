package chat_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// nextActivityItem skips past anything else on the personal topic (a
// ChannelMuted echo, say) to the next activity item.
func nextActivityItem(t *testing.T, sub *events.Subscription) *realtimev1.ActivityItemCreated {
	t.Helper()
	for {
		if item := nextEvent(t, sub).GetActivityItemCreated(); item != nil {
			return item
		}
	}
}

// noActivityItem fails if an activity item is waiting on the personal
// topic. Activity is recorded before SendMessage returns, so there is
// nothing to wait for; anything else published there is skipped.
func noActivityItem(t *testing.T, sub *events.Subscription, what string) {
	t.Helper()
	for {
		select {
		case event := <-sub.Events():
			if item := event.GetActivityItemCreated(); item != nil {
				t.Errorf("%s: got an activity item: %+v", what, item.Item)
			}
		case <-time.After(150 * time.Millisecond):
			return
		}
	}
}

// Someone who muted where a message is gets no activity item for it and
// no event, by their own channel, space or thread row, and whatever the
// kind: a mention is left out as a plain message is. Someone beside them
// who has not muted it still gets theirs. Unmuting brings nothing back,
// and an item written before the mute is listed as muted.
func TestMutedRecipientGetsNoActivity(t *testing.T) {
	pool, bus, svc := newTestService(t)
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	casey := newUser(t, pool, "casey", authctx.RoleMember)
	sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID, channelID := sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	joinSpace(t, svc, owner, spaceID, bea, casey)
	sub := bus.Subscribe("user:" + authctx.UserID(bea))
	defer sub.Close()
	caseySub := bus.Subscribe("user:" + authctx.UserID(casey))
	defer caseySub.Close()

	send := func(t *testing.T, req *chatv1.SendMessageRequest) *chatv1.Message {
		t.Helper()
		if req.ChannelId == "" {
			req.ChannelId = channelID
		}
		res, err := svc.SendMessage(owner, connect.NewRequest(req))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Message
	}
	feed := func(t *testing.T, who context.Context) *chatv1.ListActivityResponse {
		t.Helper()
		list, err := svc.ListActivity(who, connect.NewRequest(&chatv1.ListActivityRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return list.Msg
	}
	stored := func(t *testing.T, who context.Context) int {
		t.Helper()
		var count int
		if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM activity_items WHERE user_id = $1`, authctx.UserID(who)).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}
	both := mentionOf(bea) + " " + mentionOf(casey) + " "
	// quiet sends something bea has muted and casey has not: bea gets
	// no item, no event and nothing new in her list; casey gets hers.
	quiet := func(t *testing.T, what string, req *chatv1.SendMessageRequest) {
		t.Helper()
		before, listed := stored(t, bea), feed(t, bea)
		sent := send(t, req)
		noActivityItem(t, sub, what)
		if after := stored(t, bea); after != before {
			t.Errorf("%s: bea has %d more activity items, want none", what, after-before)
		}
		if now := feed(t, bea); len(now.Items) != len(listed.Items) || now.UnreadCount != listed.UnreadCount {
			t.Errorf("%s: bea's list went from %d items (%d unread) to %d (%d)", what,
				len(listed.Items), listed.UnreadCount, len(now.Items), now.UnreadCount)
		}
		if item := nextActivityItem(t, caseySub).Item; item.MessageId != sent.Id || item.Muted || item.ReadAt != nil {
			t.Errorf("%s: casey, who muted nothing, got %+v; want an unread, unmuted item about the message", what, item)
		}
	}

	// Unmuted.
	first := send(t, &chatv1.SendMessageRequest{Content: both + "one"})
	if item := nextActivityItem(t, sub).Item; item.MessageId != first.Id || item.Muted {
		t.Errorf("unmuted mention: event = %+v, want an unmuted item about the message", item)
	}
	nextActivityItem(t, caseySub)
	if list := feed(t, bea); len(list.Items) != 1 || list.Items[0].Muted {
		t.Errorf("unmuted mention: listed %+v, want the one item, unmuted", list.Items)
	}

	// Bea's own channel row. The item from before is listed as muted.
	if _, err := svc.SetChannelMuted(bea, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: channelID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	quiet(t, "muted channel", &chatv1.SendMessageRequest{Content: both + "two"})
	if list := feed(t, bea); len(list.Items) != 1 || !list.Items[0].Muted {
		t.Errorf("muted channel: listed %+v, want the earlier item, muted", list.Items)
	}

	// Bea's own space row, with the channel unmuted again: unmuting
	// brought nothing back.
	if _, err := svc.SetChannelMuted(bea, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: channelID, Muted: false})); err != nil {
		t.Fatal(err)
	}
	if list := feed(t, bea); len(list.Items) != 1 || list.Items[0].MessageId != first.Id {
		t.Errorf("after unmuting: listed %+v, want only the item from before the mute", list.Items)
	}
	if _, err := svc.SetSpaceMuted(bea, connect.NewRequest(&chatv1.SetSpaceMutedRequest{SpaceId: spaceID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	quiet(t, "muted space", &chatv1.SendMessageRequest{Content: both + "three"})
	// A reply to her message there is left out the same way.
	hers, err := svc.SendMessage(bea, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "mine"}))
	if err != nil {
		t.Fatal(err)
	}
	quiet(t, "reply in a muted space", &chatv1.SendMessageRequest{Content: mentionOf(casey) + " hers", ReplyToMessageId: hers.Msg.Message.Id})
	if _, err := svc.SetSpaceMuted(bea, connect.NewRequest(&chatv1.SetSpaceMutedRequest{SpaceId: spaceID, Muted: false})); err != nil {
		t.Fatal(err)
	}

	// Her own row for a thread: neither a plain reply there nor a
	// mention in one. The channel around it still tells her.
	root := send(t, &chatv1.SendMessageRequest{Content: both + "a thread"})
	nextActivityItem(t, sub)
	nextActivityItem(t, caseySub)
	for _, who := range []context.Context{bea, casey} {
		if _, err := svc.SendMessage(who, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "in", ThreadRootId: root.Id})); err != nil {
			t.Fatal(err)
		}
	}
	drainEvents(sub)
	drainEvents(caseySub)
	if _, err := svc.SetThreadMuted(bea, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	quiet(t, "reply in a muted thread", &chatv1.SendMessageRequest{Content: "a reply", ThreadRootId: root.Id})
	quiet(t, "mention in a muted thread", &chatv1.SendMessageRequest{Content: both + "you two", ThreadRootId: root.Id})
	outside := send(t, &chatv1.SendMessageRequest{Content: both + "out here"})
	if item := nextActivityItem(t, sub).Item; item.MessageId != outside.Id || item.Muted {
		t.Errorf("mention outside the muted thread: event = %+v, want an unmuted item about it", item)
	}
	nextActivityItem(t, caseySub)

	// A direct message has no space, so only its own row applies.
	group := openDM(t, svc, owner, authctx.UserID(bea), authctx.UserID(casey))
	dmChannel := group.Channel.Id
	hello := send(t, &chatv1.SendMessageRequest{ChannelId: dmChannel, Content: "hello"})
	if item := nextActivityItem(t, sub).Item; item.MessageId != hello.Id || item.Kind != chatv1.ActivityKind_ACTIVITY_KIND_DM || item.Muted {
		t.Errorf("unmuted conversation: event = %+v, want an unmuted dm item", item)
	}
	nextActivityItem(t, caseySub)
	if _, err := svc.SetChannelMuted(bea, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: dmChannel, Muted: true})); err != nil {
		t.Fatal(err)
	}
	quiet(t, "muted conversation", &chatv1.SendMessageRequest{ChannelId: dmChannel, Content: "psst"})
	quiet(t, "mention in a muted conversation", &chatv1.SendMessageRequest{ChannelId: dmChannel, Content: mentionOf(bea) + " psst"})
}

// An activity item previews the message it is about, so a token sees it
// only with the grant that message needs.
func TestActivityListFollowsTheReadGrants(t *testing.T) {
	pool, _, svc := newTestService(t)
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	beaID := authctx.UserID(bea)
	sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	inv, _ := svc.CreateInvite(owner, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: sp.Msg.Space.Id}))
	if _, err := svc.JoinSpace(bea, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
		t.Fatal(err)
	}
	// One mention in the space, one direct message: two items for bea.
	if _, err := svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: sp.Msg.DefaultChannel.Id, Content: mentionOf(bea) + " the gate"})); err != nil {
		t.Fatal(err)
	}
	dm, err := svc.OpenDirectMessage(owner, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{beaID}}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: dm.Msg.DirectMessage.Channel.Id, Content: "the secret word"})); err != nil {
		t.Fatal(err)
	}

	asToken := func(grants ...authctx.Action) context.Context {
		return authctx.WithIdentity(context.Background(), authctx.Identity{UserID: beaID, Role: authctx.RoleMember, Kind: authctx.KindPerson,
			Credential: authctx.Credential{ID: uuid.NewString(), Kind: authctx.CredentialPersonalToken, Grants: grants}})
	}
	kinds := func(ctx context.Context) []chatv1.ActivityKind {
		t.Helper()
		list, err := svc.ListActivity(ctx, connect.NewRequest(&chatv1.ListActivityRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		out := []chatv1.ActivityKind{}
		for _, it := range list.Msg.Items {
			out = append(out, it.Kind)
			if it.Kind == chatv1.ActivityKind_ACTIVITY_KIND_DM && !strings.Contains(it.Preview, "secret") {
				t.Errorf("DM preview lost: %q", it.Preview)
			}
		}
		return out
	}
	if got := kinds(bea); len(got) != 2 {
		t.Fatalf("session sees %v, want both", got)
	}
	if got := kinds(asToken(authctx.ActivityRead, authctx.MessagesRead, authctx.DMsRead)); len(got) != 2 {
		t.Errorf("with both reads saw %v, want both", got)
	}
	for _, grants := range [][]authctx.Action{
		{authctx.ActivityRead},
		{authctx.ActivityRead, authctx.MessagesRead},
		{authctx.ActivityRead, authctx.DMsRead},
	} {
		if _, err := svc.ListActivity(asToken(grants...), connect.NewRequest(&chatv1.ListActivityRequest{})); code(err) != connect.CodePermissionDenied {
			t.Errorf("activity with %v: %v", grants, err)
		}
	}
}
