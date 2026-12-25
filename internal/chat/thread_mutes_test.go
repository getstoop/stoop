package chat_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// Who is in a thread, its new-reply count per person, read markers, and
// mutes (STOOP-433).
func TestThreadMutesAndReads(t *testing.T) {
	pool, bus, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	cara := newUser(t, pool, "cara", authctx.RoleMember)
	dot := newUser(t, pool, "dot", authctx.RoleMember)
	sp, err := svc.CreateSpace(ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID, channelID := sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	inv, _ := svc.CreateInvite(ada, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: spaceID}))
	for _, member := range []context.Context{bea, cara, dot} {
		if _, err := svc.JoinSpace(member, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
			t.Fatal(err)
		}
	}
	send := func(ctx context.Context, content, rootID string) *chatv1.Message {
		t.Helper()
		res, err := svc.SendMessage(ctx, connect.NewRequest(&chatv1.SendMessageRequest{
			ChannelId: channelID, Content: content, ThreadRootId: rootID,
		}))
		if err != nil {
			t.Fatalf("send %q: %v", content, err)
		}
		return res.Msg.Message
	}
	// summary is the root's thread summary as one person's page shows it.
	summary := func(ctx context.Context, rootID string) *chatv1.ThreadSummary {
		t.Helper()
		res, err := svc.ListMessages(ctx, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID}))
		if err != nil {
			t.Fatal(err)
		}
		for _, message := range res.Msg.Messages {
			if message.Id == rootID {
				return message.Thread
			}
		}
		t.Fatalf("root %s not on the page", rootID)
		return nil
	}
	expect := func(who string, ctx context.Context, rootID string, participating, muted bool, unread int32) {
		t.Helper()
		got := summary(ctx, rootID)
		if got.Participating != participating || got.Muted != muted || got.UnreadCount != unread {
			t.Errorf("%s sees participating=%v muted=%v unread=%d, want %v %v %d",
				who, got.Participating, got.Muted, got.UnreadCount, participating, muted, unread)
		}
	}

	expectMarker := func(who string, ctx context.Context, rootID, want string) {
		t.Helper()
		if got := summary(ctx, rootID).LastReadMessageId; got != want {
			t.Errorf("%s: last_read_message_id = %q, want %q", who, got, want)
		}
	}

	root := send(ada, "@channel who has the ladder?", "")
	beaFirst := send(bea, "mine, in the garage", root.Id)
	beaSecond := send(bea, mentionOf(cara)+" you borrowed it last", root.Id)

	expect("ada (started it)", ada, root.Id, true, false, 2)
	expect("bea (replied)", bea, root.Id, true, false, 0)
	expect("cara (named)", cara, root.Id, true, false, 2)
	expect("dot (only @channel)", dot, root.Id, false, false, 0)
	expectMarker("ada before reading", ada, root.Id, "")
	expectMarker("bea after replying", bea, root.Id, beaSecond.Id)
	expectMarker("dot before reading", dot, root.Id, "")

	// Reading moves forward only, to the newest reply or a named one.
	sub := bus.Subscribe(events.UserTopic(authctx.UserID(ada)))
	defer sub.Close()
	read, err := svc.MarkThreadRead(ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if read.Msg.LastReadMessageId != beaSecond.Id {
		t.Errorf("marker = %s, want the newest reply", read.Msg.LastReadMessageId)
	}
	if ev := nextEvent(t, sub).GetThreadRead(); ev == nil || ev.RootMessageId != root.Id || ev.LastReadMessageId != beaSecond.Id {
		t.Errorf("ThreadRead event = %v", ev)
	}
	expect("ada after reading", ada, root.Id, true, false, 0)
	expectMarker("ada after reading", ada, root.Id, beaSecond.Id)
	expectMarker("cara after ada reads", cara, root.Id, "")
	// The marker is a plain fact, so someone outside the thread has one too.
	if _, err := svc.MarkThreadRead(dot, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id, ReplyId: beaFirst.Id})); err != nil {
		t.Fatal(err)
	}
	expect("dot after reading", dot, root.Id, false, false, 0)
	expectMarker("dot after reading", dot, root.Id, beaFirst.Id)
	back, err := svc.MarkThreadRead(cara, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id, ReplyId: beaSecond.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if back.Msg.LastReadMessageId != beaSecond.Id {
		t.Errorf("cara's marker = %s", back.Msg.LastReadMessageId)
	}
	back, err = svc.MarkThreadRead(cara, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id, ReplyId: beaFirst.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if back.Msg.LastReadMessageId != beaSecond.Id {
		t.Errorf("marking an earlier reply moved cara's marker back to %s", back.Msg.LastReadMessageId)
	}

	// Replying reads the thread up to your own reply.
	send(cara, "it's back in the garage", root.Id)
	expect("ada after cara replies", ada, root.Id, true, false, 1)
	expect("cara after replying", cara, root.Id, true, false, 0)

	// A mute hides the count and stays through a reply.
	if _, err := svc.SetThreadMuted(ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	var muted *realtimev1.ThreadMuted
	for muted == nil { // replies before it tell ada about them on the same topic
		muted = nextEvent(t, sub).GetThreadMuted()
	}
	if ev := muted; !ev.Muted || ev.RootMessageId != root.Id {
		t.Errorf("ThreadMuted event = %v", ev)
	}
	adaLast := send(ada, "thanks all", root.Id)
	send(bea, "any time", root.Id)
	expect("ada muted", ada, root.Id, true, true, 0)
	expectMarker("ada muted", ada, root.Id, adaLast.Id)

	mutes, err := svc.ListThreadMutes(ada, connect.NewRequest(&chatv1.ListThreadMutesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if got := mutes.Msg.Threads; len(got) != 1 || got[0].Root.GetId() != root.Id || got[0].SpaceId != spaceID || got[0].ChannelId != channelID {
		t.Errorf("ListThreadMutes = %v, want the one thread", got)
	}

	if _, err := svc.SetThreadMuted(ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id})); err != nil {
		t.Fatal(err)
	}
	expect("ada unmuted", ada, root.Id, true, false, 1)

	// Refusals: a reply is not a root, a reply from another thread can't
	// be a marker, and an outsider learns nothing.
	other := send(ada, "another question", "")
	otherReply := send(bea, "another answer", other.Id)
	if _, err := svc.SetThreadMuted(ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: otherReply.Id, Muted: true})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("muting a reply: %v, want InvalidArgument", err)
	}
	if _, err := svc.MarkThreadRead(ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id, ReplyId: otherReply.Id})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("marking with another thread's reply: %v, want InvalidArgument", err)
	}
	outsider := newUser(t, pool, "eve", authctx.RoleMember)
	if _, err := svc.SetThreadMuted(outsider, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err == nil {
		t.Error("an outsider muted a thread")
	}

	// A thread in a space you left drops off your list.
	if _, err := svc.SetThreadMuted(bea, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.LeaveSpace(bea, connect.NewRequest(&chatv1.LeaveSpaceRequest{SpaceId: spaceID})); err != nil {
		t.Fatal(err)
	}
	left, err := svc.ListThreadMutes(bea, connect.NewRequest(&chatv1.ListThreadMutesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(left.Msg.Threads) != 0 {
		t.Errorf("bea still lists %d muted threads after leaving", len(left.Msg.Threads))
	}
}

// A muted thread in a voice channel leaves Profile → Muted while voice is
// off, as the channel does, and comes back with it.
func TestThreadMutesHideWithVoiceOff(t *testing.T) {
	pool, _, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	sp, err := svc.CreateSpace(ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	policy := &voicePolicy{on: true}
	svc.UseInstancePolicy(policy)
	voice, err := svc.CreateChannel(ada, connect.NewRequest(&chatv1.CreateChannelRequest{
		SpaceId: sp.Msg.Space.Id, Name: "hangout", Kind: chatv1.ChannelKind_CHANNEL_KIND_VOICE,
	}))
	if err != nil {
		t.Fatal(err)
	}
	root, err := svc.SendMessage(ada, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: voice.Msg.Channel.Id, Content: "game at nine"}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetThreadMuted(ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Msg.Message.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	listed := func() int {
		t.Helper()
		res, err := svc.ListThreadMutes(ada, connect.NewRequest(&chatv1.ListThreadMutesRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return len(res.Msg.Threads)
	}
	if got := listed(); got != 1 {
		t.Errorf("voice on: %d muted threads listed, want 1", got)
	}
	policy.on = false
	if got := listed(); got != 0 {
		t.Errorf("voice off: %d muted threads listed, want 0", got)
	}
	policy.on = true
	if got := listed(); got != 1 {
		t.Errorf("voice back on: %d muted threads listed, want 1", got)
	}
}

// A thread's line is at you exactly when its Activity card is: an unread
// mention of the reader or reply to their message in it, while the line
// shows new replies (STOOP-725).
func TestThreadLineAtYouMatchesActivity(t *testing.T) {
	fixture := newCardsFixture(t)
	// line is ada's summary of the root, as her page shows it.
	line := func(rootID string) *chatv1.ThreadSummary {
		t.Helper()
		res, err := fixture.svc.ListMessages(fixture.ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: fixture.channelID}))
		if err != nil {
			t.Fatal(err)
		}
		for _, message := range res.Msg.Messages {
			if message.Id == rootID {
				return message.Thread
			}
		}
		t.Fatalf("root %s not on the page", rootID)
		return nil
	}
	// expect checks the line and, when the thread has a card, that its
	// card says the same.
	expect := func(step string, rootID string, unread int32, atYou bool) {
		t.Helper()
		got := line(rootID)
		if got.UnreadCount != unread || got.AtYou != atYou {
			t.Errorf("%s: line unread=%d at_you=%v, want %d %v", step, got.UnreadCount, got.AtYou, unread, atYou)
		}
		for _, card := range fixture.list(threads).Cards {
			if card.Key == "thread:"+rootID && card.Unread && card.AtYou != atYou {
				t.Errorf("%s: card at_you=%v, line %v", step, card.AtYou, atYou)
			}
		}
	}
	read := func(rootID string) {
		t.Helper()
		if _, err := fixture.svc.MarkThreadRead(fixture.ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: rootID})); err != nil {
			t.Fatal(err)
		}
	}

	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: root.Id})
	expect("a plain reply", root.Id, 1, false)
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " yours?", ThreadRootId: root.Id})
	expect("a mention", root.Id, 2, true)
	read(root.Id)
	expect("read in the thread", root.Id, 0, false)

	mine := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "I have one", ThreadRootId: root.Id})
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: "bring it", ThreadRootId: root.Id, ReplyToMessageId: mine.Id})
	expect("a reply to ada's reply", root.Id, 1, true)

	// Read in Activity: the card is read, so the line's new replies are
	// no longer at her.
	fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{"thread:" + root.Id}})
	expect("read in Activity", root.Id, 1, false)
	read(root.Id)

	// @channel in a thread is a mention for everyone in the channel.
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "@channel ladder's back", ThreadRootId: root.Id})
	expect("@channel", root.Id, 1, true)

	// A muted thread counts nothing, and is not at you either.
	if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	if got := line(root.Id); got.UnreadCount != 0 || got.AtYou {
		t.Errorf("muted: line unread=%d at_you=%v, want 0 false", got.UnreadCount, got.AtYou)
	}
}

// One to one, a thread's line counts the replies its reader has not read,
// whether or not they are in the thread; in a group conversation, as in a
// space, only for someone in it. A mute counts nothing, and the count is
// no part of the conversation's own.
func TestThreadLineCountsEveryReplyOneToOne(t *testing.T) {
	fixture := newCardsFixture(t)
	group := openDM(t, fixture.svc, fixture.ada, fixture.beaID, fixture.caseyID).Channel.Id
	// talk is bea answering herself twice, in a thread ada is not in.
	talk := func(channelID string) (root, first *chatv1.Message) {
		root = fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: channelID, Content: "lost my keys"})
		first = fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: channelID, Content: "still looking", ThreadRootId: root.Id})
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: channelID, Content: "found them", ThreadRootId: root.Id})
		return root, first
	}
	expect := func(step string, who context.Context, root *chatv1.Message, want int32) {
		t.Helper()
		res, err := fixture.svc.ListMessages(who, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: root.ChannelId}))
		if err != nil {
			t.Fatal(err)
		}
		for _, message := range res.Msg.Messages {
			if message.Id == root.Id {
				if got := message.Thread; got.UnreadCount != want || got.AtYou {
					t.Errorf("%s: unread_count %d, at_you %v; want %d and false", step, got.UnreadCount, got.AtYou, want)
				}
				return
			}
		}
		t.Fatalf("%s: root not on the page", step)
	}

	root, first := talk(fixture.dm)
	expect("one to one", fixture.ada, root, 2)
	expect("one to one, their own replies", fixture.bea, root, 0)
	if got := fixture.conversation(fixture.dm).UnreadCount; got != 1 {
		t.Errorf("conversation unread_count = %d, want 1, the root alone", got)
	}
	if _, err := fixture.svc.MarkThreadRead(fixture.ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id, ReplyId: first.Id})); err != nil {
		t.Fatal(err)
	}
	expect("one to one, read to the first reply", fixture.ada, root, 1)
	if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	expect("one to one, muted", fixture.ada, root, 0)

	inGroup, _ := talk(group)
	expect("a group", fixture.ada, inGroup, 0)
	inSpace, _ := talk(fixture.channelID)
	expect("a space", fixture.ada, inSpace, 0)
}
