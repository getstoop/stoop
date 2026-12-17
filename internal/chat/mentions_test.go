package chat_test

import (
	"context"
	"reflect"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
)

func TestMentionsAndActivity(t *testing.T) {
	pool, bus, svc := newTestService(t)
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	cal := newUser(t, pool, "cal", authctx.RoleMember)
	stranger := newUser(t, pool, "stranger", authctx.RoleMember) // exists, not a member

	sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID, channelID := sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	noWelcome(t, svc, owner, spaceID)
	inv, _ := svc.CreateInvite(owner, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: spaceID}))
	for _, ctx := range []context.Context{bea, cal} {
		if _, err := svc.JoinSpace(ctx, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
			t.Fatal(err)
		}
	}
	beaEvents := bus.Subscribe("user:" + authctx.UserID(bea))
	defer beaEvents.Close()

	// Owner mentions bea, themselves, and a non-member; a plain @cal is text.
	res, err := svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: channelID, Content: "hey " + mentionOf(bea) + " and " + mentionOf(owner) + ", also " + mentionOf(stranger) + ", @cal and email@example.com",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{authctx.UserID(bea)}; !reflect.DeepEqual(res.Msg.Message.MentionUserIds, want) {
		t.Errorf("mention_user_ids = %v, want %v (member only, no self, no non-member, no email)", res.Msg.Message.MentionUserIds, want)
	}

	// bea gets an activity item live and on the list; cal gets nothing.
	ev := <-beaEvents.Events()
	nc := ev.GetActivityItemCreated()
	if nc == nil || nc.Item.Actor.Username != "owner" || nc.Item.ChannelId != channelID || nc.Item.Preview == "" {
		t.Fatalf("expected ActivityItemCreated for bea, got %v", ev)
	}
	list, err := svc.HeldActivity(bea)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || chat.UnreadActivity(list) != 1 || list[0].ReadAt != nil {
		t.Errorf("bea's activity = %+v", list)
	}
	calList, _ := svc.HeldActivity(cal)
	if len(calList) != 0 {
		t.Errorf("cal should have no activity, got %d", len(calList))
	}

	// ListMessages carries the mentions back.
	msgs, _ := svc.ListMessages(bea, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID}))
	if len(msgs.Msg.Messages) != 1 || len(msgs.Msg.Messages[0].MentionUserIds) != 1 {
		t.Errorf("ListMessages mentions = %+v", msgs.Msg.Messages)
	}

	// Mark read by id, then a second mention and mark-all.
	if _, err := svc.MarkActivityRead(bea, connect.NewRequest(&chatv1.MarkActivityReadRequest{Ids: []string{list[0].Id}})); err != nil {
		t.Errorf("mark read: %v", err)
	}
	if held, _ := svc.HeldActivity(bea); chat.UnreadActivity(held) != 0 {
		t.Errorf("mark read: %d unread", chat.UnreadActivity(held))
	}
	if _, err := svc.SendMessage(cal, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: mentionOf(bea) + " again"})); err != nil {
		t.Fatal(err)
	}
	<-beaEvents.Events()
	list, _ = svc.HeldActivity(bea)
	if len(list) != 2 || chat.UnreadActivity(list) != 1 {
		t.Errorf("after second mention: %d activity items, %d unread", len(list), chat.UnreadActivity(list))
	}
	mr, _ := svc.MarkActivityRead(bea, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true}))
	if held, _ := svc.HeldActivity(bea); chat.UnreadActivity(held) != 0 || mr.Msg.ForYouAlert {
		t.Errorf("mark all: unread = %d, %v", chat.UnreadActivity(held), mr.Msg)
	}
	// Another user's ids are not yours to mark.
	if _, err := svc.SendMessage(cal, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: mentionOf(bea) + " once more"})); err != nil {
		t.Fatal(err)
	}
	<-beaEvents.Events()
	held, _ := svc.HeldActivity(bea)
	_, _ = svc.MarkActivityRead(cal, connect.NewRequest(&chatv1.MarkActivityReadRequest{Ids: []string{held[0].Id}}))
	if held, _ := svc.HeldActivity(bea); chat.UnreadActivity(held) != 1 {
		t.Errorf("cal marking bea's read it: %d unread", chat.UnreadActivity(held))
	}
}

func TestMentionEntireChannel(t *testing.T) {
	pool, _, svc := newTestService(t)
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	cal := newUser(t, pool, "cal", authctx.RoleMember)
	sp, _ := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	spaceID, channelID := sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	noWelcome(t, svc, owner, spaceID)
	inv, _ := svc.CreateInvite(owner, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: spaceID}))
	for _, ctx := range []context.Context{bea, cal} {
		if _, err := svc.JoinSpace(ctx, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
			t.Fatal(err)
		}
	}

	// Owner: everyone but the author is mentioned and notified.
	res, err := svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "@channel game night"}))
	if err != nil {
		t.Fatal(err)
	}
	if !res.Msg.Message.MentionsEntireChannel || len(res.Msg.Message.MentionUserIds) != 2 {
		t.Errorf("owner @channel: %+v", res.Msg.Message)
	}
	for _, ctx := range []context.Context{bea, cal} {
		activity, _ := svc.HeldActivity(ctx)
		if chat.UnreadActivity(activity) != 1 {
			t.Errorf("member unread after @channel = %d", chat.UnreadActivity(activity))
		}
	}

	// Member: plain text, nobody notified.
	res, err = svc.SendMessage(bea, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "@channel ignore me"}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Message.MentionsEntireChannel || len(res.Msg.Message.MentionUserIds) != 0 {
		t.Errorf("member @channel should be plain text: %+v", res.Msg.Message)
	}
	activity, _ := svc.HeldActivity(cal)
	if chat.UnreadActivity(activity) != 1 {
		t.Errorf("cal unread after member's @channel = %d, want still 1", chat.UnreadActivity(activity))
	}

	// The retired @everyone is plain text even from the owner.
	res, err = svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "@everyone old habits"}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Message.MentionsEntireChannel || len(res.Msg.Message.MentionUserIds) != 0 {
		t.Errorf("@everyone should be plain text: %+v", res.Msg.Message)
	}
	activity, _ = svc.HeldActivity(cal)
	if chat.UnreadActivity(activity) != 1 {
		t.Errorf("cal unread after @everyone = %d, want still 1", chat.UnreadActivity(activity))
	}

	// ListMessages carries the flag.
	msgs, _ := svc.ListMessages(cal, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID}))
	if !msgs.Msg.Messages[0].MentionsEntireChannel || msgs.Msg.Messages[1].MentionsEntireChannel || msgs.Msg.Messages[2].MentionsEntireChannel {
		t.Errorf("ListMessages mentions_entire_channel flags wrong: %+v", msgs.Msg.Messages)
	}
}

type fakePresence []string

func (p fakePresence) OnlineUserIDs(_ context.Context, ids []string) ([]string, error) {
	var out []string
	for _, id := range ids {
		for _, on := range p {
			if id == on {
				out = append(out, id)
			}
		}
	}
	return out, nil
}

func TestMentionHere(t *testing.T) {
	pool, _, svc := newTestService(t)
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	cal := newUser(t, pool, "cal", authctx.RoleMember)
	sp, _ := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	spaceID, channelID := sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	inv, _ := svc.CreateInvite(owner, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: spaceID}))
	for _, ctx := range []context.Context{bea, cal} {
		if _, err := svc.JoinSpace(ctx, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
			t.Fatal(err)
		}
	}
	// Only bea (and the owner) are online.
	svc.UsePresence(fakePresence{authctx.UserID(owner), authctx.UserID(bea)})

	res, err := svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "@here quick one"}))
	if err != nil {
		t.Fatal(err)
	}
	if !res.Msg.Message.MentionsHere || res.Msg.Message.MentionsEntireChannel || len(res.Msg.Message.MentionUserIds) != 1 || res.Msg.Message.MentionUserIds[0] != authctx.UserID(bea) {
		t.Errorf("@here: %+v", res.Msg.Message)
	}
	beaActivity, _ := svc.HeldActivity(bea)
	calActivity, _ := svc.HeldActivity(cal)
	if chat.UnreadActivity(beaActivity) != 1 || chat.UnreadActivity(calActivity) != 0 {
		t.Errorf("@here notified bea=%d cal=%d, want 1/0", chat.UnreadActivity(beaActivity), chat.UnreadActivity(calActivity))
	}
	// Member: plain text.
	res, _ = svc.SendMessage(bea, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "@here nope"}))
	if res.Msg.Message.MentionsHere || len(res.Msg.Message.MentionUserIds) != 0 {
		t.Errorf("member @here should be plain: %+v", res.Msg.Message)
	}
}

// @channel and @here in code or an address are text and tell nobody; in
// a spoiler or a link's words they are words the message shows.
func TestEntireChannelOutsideCodeOnly(t *testing.T) {
	fixture := newGroupFixture(t)
	for _, content := range []string{"`@channel`", "```\n@here\n```", "see https://x.example/@channel", "[docs](https://x.example/@here)"} {
		sent := fixture.sendTo(t, fixture.owner, fixture.generalID, content)
		if sent.MentionsEntireChannel || sent.MentionsHere || len(sent.MentionUserIds) != 0 {
			t.Errorf("%q mentioned: %+v", content, sent)
		}
	}
	if unread := fixture.unread(t, fixture.cal); unread != 0 {
		t.Errorf("cal has %d unread from @channel in code or an address", unread)
	}
	for _, content := range []string{"||@channel||", "[ping @channel](https://x.example)"} {
		if sent := fixture.sendTo(t, fixture.owner, fixture.generalID, content); !sent.MentionsEntireChannel {
			t.Errorf("%q did not mention the channel: %+v", content, sent)
		}
	}
	if unread := fixture.unread(t, fixture.cal); unread != 2 {
		t.Errorf("cal has %d unread, want 2", unread)
	}
}
