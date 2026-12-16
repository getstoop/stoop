package chat_test

import (
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// A direct message and a thread reply are one activity item per message,
// as a mention is (messaging.md → One item per message): a later message
// adds an item under its own id and leaves the earlier one as it was,
// unread or read, so each id a client holds stays good.
func TestOneActivityItemPerMessage(t *testing.T) {
	fx := newReadActivityFixture(t)
	sub := fx.bus.Subscribe("user:" + authctx.UserID(fx.ada))
	defer sub.Close()
	list := func() *chatv1.ListActivityResponse {
		t.Helper()
		res, err := fx.svc.ListActivity(fx.ada, connect.NewRequest(&chatv1.ListActivityRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	// ofKind are ada's listed items of a kind in a channel, newest first.
	ofKind := func(kind chatv1.ActivityKind, channelID string) []*chatv1.ActivityItem {
		t.Helper()
		var out []*chatv1.ActivityItem
		for _, item := range list().Items {
			if item.Kind == kind && item.ChannelId == channelID {
				out = append(out, item)
			}
		}
		return out
	}

	// A conversation: three messages, three items, a mention from
	// elsewhere between them left where it is.
	opened, err := fx.svc.OpenDirectMessage(fx.bea, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{authctx.UserID(fx.ada)}}))
	if err != nil {
		t.Fatal(err)
	}
	dmID := opened.Msg.DirectMessage.Channel.Id
	hey := fx.send(fx.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "hey"})
	first := nextActivityItem(t, sub).Item
	fx.send(fx.casey, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " look"})
	nextActivityItem(t, sub)
	there := fx.send(fx.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "you there?"})
	second := nextActivityItem(t, sub).Item
	if second.Id <= first.Id || second.Kind != chatv1.ActivityKind_ACTIVITY_KIND_DM || second.MessageId != there.Id ||
		second.Preview != "you there?" || second.ReadAt != nil {
		t.Fatalf("second message's event = %+v, want an unread dm item about it with an id after %s", second, first.Id)
	}
	feed := list()
	if feed.UnreadCount != 3 || len(feed.Items) != 3 || feed.Items[0].Id != second.Id ||
		feed.Items[1].Kind != chatv1.ActivityKind_ACTIVITY_KIND_MENTION ||
		feed.Items[2].Id != first.Id || feed.Items[2].MessageId != hey.Id || feed.Items[2].ReadAt != nil {
		t.Fatalf("after two messages and a mention: %d unread, items %+v; want the second, the mention, then the first under its id, all unread", feed.UnreadCount, feed.Items)
	}

	// Reading the first by its id reads it alone, and the next message
	// is one more item.
	if _, err := fx.svc.MarkActivityRead(fx.ada, connect.NewRequest(&chatv1.MarkActivityReadRequest{Ids: []string{first.Id}})); err != nil {
		t.Fatal(err)
	}
	// The feed's own count: MarkActivityRead's counts cards, which leave
	// direct messages out.
	if unread := list().UnreadCount; unread != 2 {
		t.Errorf("reading the first item: %d unread, want 2", unread)
	}
	fx.send(fx.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "hello?"})
	nextActivityItem(t, sub)
	if got := ofKind(chatv1.ActivityKind_ACTIVITY_KIND_DM, dmID); len(got) != 3 ||
		got[0].ReadAt != nil || got[1].Id != second.Id || got[1].ReadAt != nil || got[2].Id != first.Id || got[2].ReadAt == nil {
		t.Errorf("the conversation's items = %+v, want three, the oldest alone read", got)
	}

	// A conversation read as it arrives: each message's item is born
	// read or read by the marker, and none is folded into another.
	if _, err := fx.svc.MarkChannelRead(fx.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: dmID})); err != nil {
		t.Fatal(err)
	}
	for _, content := range []string{"one", "two"} {
		sent := fx.send(fx.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: content})
		nextActivityItem(t, sub)
		if _, err := fx.svc.MarkChannelRead(fx.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: dmID, MessageId: sent.Id})); err != nil {
			t.Fatal(err)
		}
	}
	got := ofKind(chatv1.ActivityKind_ACTIVITY_KIND_DM, dmID)
	if len(got) != 5 {
		t.Fatalf("the conversation has %d items after five messages, want 5", len(got))
	}
	for _, item := range got {
		if item.ReadAt == nil {
			t.Errorf("item %s about %s is unread after the conversation was read", item.Id, item.MessageId)
		}
	}

	// A thread, the same way.
	root := fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "a thread"})
	mine := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: root.Id})
	threadFirst := nextActivityItem(t, sub).Item
	if threadFirst.Kind != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY || threadFirst.ThreadRootId != root.Id || threadFirst.MessageId != mine.Id {
		t.Fatalf("bea's reply = %+v, want a thread_reply naming the thread", threadFirst)
	}
	still := fx.send(fx.casey, &chatv1.SendMessageRequest{Content: "still here", ThreadRootId: root.Id})
	threadSecond := nextActivityItem(t, sub).Item
	if threadSecond.Id <= threadFirst.Id || threadSecond.Kind != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY ||
		threadSecond.ThreadRootId != root.Id || threadSecond.MessageId != still.Id || threadSecond.ReadAt != nil {
		t.Fatalf("casey's reply = %+v, want an unread thread_reply about it with an id after %s", threadSecond, threadFirst.Id)
	}
	if got := ofKind(chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY, fx.channelID); len(got) != 2 ||
		got[0].Id != threadSecond.Id || got[1].Id != threadFirst.Id || got[1].MessageId != mine.Id || got[1].ReadAt != nil {
		t.Errorf("the thread's items = %+v, want one for each reply, both unread, the first under its id", got)
	}
}
