package chat_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// A ThreadRead carries the reader's half of the thread line after the
// read, so a read that stops short of the newest reply leaves it counting
// what is still unread, on every device (STOOP-748).
func TestThreadReadCarriesTheLine(t *testing.T) {
	pool, bus, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	sp, err := svc.CreateSpace(ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	channelID := sp.Msg.DefaultChannel.Id
	inv, _ := svc.CreateInvite(ada, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: sp.Msg.Space.Id}))
	if _, err := svc.JoinSpace(bea, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
		t.Fatal(err)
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
	sub := bus.Subscribe(events.UserTopic(authctx.UserID(ada)))
	defer sub.Close()
	// The next ThreadRead on ada's topic, past the other events there.
	nextRead := func() *realtimev1.ThreadRead {
		t.Helper()
		for {
			select {
			case event := <-sub.Events():
				if read := event.GetThreadRead(); read != nil {
					return read
				}
			case <-time.After(2 * time.Second):
				t.Fatal("no ThreadRead")
			}
		}
	}
	read := func(rootID, replyID string) *realtimev1.ThreadRead {
		t.Helper()
		if _, err := svc.MarkThreadRead(ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{
			MessageId: rootID, ReplyId: replyID,
		})); err != nil {
			t.Fatal(err)
		}
		return nextRead()
	}
	expect := func(what string, got *realtimev1.ThreadRead, marker string, unread int32, atYou bool) {
		t.Helper()
		if got.LastReadMessageId != marker || got.UnreadCount != unread || got.AtYou != atYou {
			t.Errorf("%s: marker=%s unread=%d atYou=%v, want %s %d %v",
				what, got.LastReadMessageId, got.UnreadCount, got.AtYou, marker, unread, atYou)
		}
	}

	root := send(ada, "who has the ladder?", "")
	first := send(bea, "mine, in the garage", root.Id)
	send(bea, mentionOf(ada)+" come and get it", root.Id)

	// The root's seq as a page shows it.
	rootSeq := func() int64 {
		t.Helper()
		res, err := svc.ListMessages(ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID}))
		if err != nil {
			t.Fatal(err)
		}
		for _, message := range res.Msg.Messages {
			if message.Id == root.Id {
				return message.Seq
			}
		}
		t.Fatal("root not on the page")
		return 0
	}

	short := read(root.Id, first.Id)
	expect("a read short of a mention", short, first.Id, 1, true)
	// The count is as of the root's seq, which the next reply moves on.
	if got := rootSeq(); short.RootSeq != got || got == 0 {
		t.Errorf("root_seq = %d, want the root's %d", short.RootSeq, got)
	}
	still := send(bea, "still there?", root.Id)
	if later := rootSeq(); later <= short.RootSeq {
		t.Errorf("a later reply left the root at seq %d, not past %d", later, short.RootSeq)
	}
	expect("a read to the newest", read(root.Id, ""), still.Id, 0, false)

	// The author's own reply reads the thread to it.
	third := send(bea, "or I can bring it", root.Id)
	mine := send(ada, "I'll come by", root.Id)
	expect("the author's own reply", nextRead(), mine.Id, 0, false)

	// A muted thread counts nothing, whatever the marker passed.
	send(bea, "it's heavy", root.Id)
	if _, err := svc.SetThreadMuted(ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	expect("a muted thread", read(root.Id, third.Id), mine.Id, 0, false)
}
