package chat_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// What push reads from chat: the names of where an item happened, and
// the recipient's waiting total, the apps' icon count for this server.
func TestPushPortAnswers(t *testing.T) {
	fixture := newAlertsFixture(t)
	ctx := context.Background()
	ada := authctx.UserID(fixture.owner)

	space, channel, err := fixture.svc.PlaceNames(ctx, fixture.channelID)
	if err != nil || space != "Porch" || channel == "" {
		t.Fatalf("PlaceNames = %q, %q, %v", space, channel, err)
	}
	if total, err := fixture.svc.WaitingTotal(ctx, ada); err != nil || total != 0 {
		t.Fatalf("nothing waiting: %d, %v", total, err)
	}

	// Two mentions in the space count two; a conversation with two
	// unread messages counts once.
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.owner) + " one"})
	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: mentionOf(fixture.owner) + " two"})
	dm, err := fixture.svc.OpenDirectMessage(fixture.bea, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{ada}}))
	if err != nil {
		t.Fatal(err)
	}
	dmID := dm.Msg.DirectMessage.Channel.Id
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "hi"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "there"})
	if total, err := fixture.svc.WaitingTotal(ctx, ada); err != nil || total != 3 {
		t.Errorf("waiting = %d, %v; want 3", total, err)
	}
	// A muted conversation counts nothing.
	if _, err := fixture.svc.SetChannelMuted(fixture.owner, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: dmID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	if total, _ := fixture.svc.WaitingTotal(ctx, ada); total != 2 {
		t.Errorf("waiting = %d with the conversation muted, want 2", total)
	}

	space, channel, err = fixture.svc.PlaceNames(ctx, dmID)
	if err != nil || space != "" || channel != "" {
		t.Errorf("a direct message's names = %q, %q, %v", space, channel, err)
	}
	if _, _, err := fixture.svc.PlaceNames(ctx, "0193a5b2-0000-7000-8000-000000000000"); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("an unknown channel: %v", err)
	}
}

// The activity event says whom it is for, so a listener on several
// people's topics can tell.
func TestActivityEventNamesItsRecipient(t *testing.T) {
	pool, bus, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	space, err := svc.CreateSpace(ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	invite, err := svc.CreateInvite(ada, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: space.Msg.Space.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.JoinSpace(bea, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: invite.Msg.Invite.Code})); err != nil {
		t.Fatal(err)
	}
	sub := bus.Subscribe(events.UserTopic(authctx.UserID(ada)))
	defer sub.Close()
	if _, err := svc.SendMessage(bea, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: space.Msg.DefaultChannel.Id, Content: mentionOf(ada) + " look",
	})); err != nil {
		t.Fatal(err)
	}
	deadline := time.After(5 * time.Second)
	for {
		select {
		case ev := <-sub.Events():
			if created := ev.GetActivityItemCreated(); created != nil {
				if created.UserId != authctx.UserID(ada) {
					t.Errorf("user_id = %q, want ada", created.UserId)
				}
				return
			}
		case <-deadline:
			t.Fatal("no ActivityItemCreated")
		}
	}
}

// The activity event says whether the conversation shows the message: a
// reply kept in its thread doesn't, one also sent there does.
func TestActivityEventSaysWhetherTheConversationShowsIt(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	sub := fixture.bus.Subscribe(events.UserTopic(fixture.adaID))
	defer sub.Close()
	shown := map[string]bool{
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "plain"}).Id:                                                true,
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "kept", ThreadRootId: root.Id}).Id:                          false,
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "both", ThreadRootId: root.Id, AlsoSendToChannel: true}).Id: true,
	}
	deadline := time.After(5 * time.Second)
	for len(shown) > 0 {
		select {
		case event := <-sub.Events():
			created := event.GetActivityItemCreated()
			if created == nil {
				continue
			}
			want, ok := shown[created.Item.MessageId]
			if !ok || created.Item.InChannel != want {
				t.Errorf("item %+v: in_channel %v, want %v", created.Item, created.Item.InChannel, want)
			}
			delete(shown, created.Item.MessageId)
		case <-deadline:
			t.Fatalf("no ActivityItemCreated for %v", shown)
		}
	}
}

// An item stays pending for push until it is read, replaced by a newer
// one, deleted with its message, or muted; it is only its recipient's.
func TestActivityPending(t *testing.T) {
	fixture := newAlertsFixture(t)
	ctx := context.Background()
	ada := authctx.UserID(fixture.owner)
	itemFor := func(messageID string) string {
		t.Helper()
		var id string
		if err := fixture.pool.QueryRow(ctx,
			`SELECT id FROM activity_items WHERE user_id = $1 AND message_id = $2`, ada, messageID).Scan(&id); err != nil {
			return ""
		}
		return id
	}
	pendingFor := func(userID, itemID string) bool {
		t.Helper()
		item, err := fixture.svc.PendingActivity(ctx, userID, itemID, placeKinds)
		if err != nil {
			t.Fatal(err)
		}
		return item != nil
	}

	first := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.owner) + " one"})
	mention := itemFor(first.Id)
	if mention == "" || !pendingFor(ada, mention) {
		t.Fatal("a fresh mention is not pending")
	}
	if pendingFor(authctx.UserID(fixture.bea), mention) {
		t.Error("someone else's item reads as pending")
	}
	// The item reads as the feed shows it now: an edit since is in it.
	if _, err := fixture.svc.EditMessage(fixture.bea, connect.NewRequest(&chatv1.EditMessageRequest{
		MessageId: first.Id, Content: mentionOf(fixture.owner) + " edited",
	})); err != nil {
		t.Fatal(err)
	}
	if item, err := fixture.svc.PendingActivity(ctx, ada, mention, placeKinds); err != nil || item == nil ||
		!strings.Contains(item.Preview, "edited") || item.Actor.GetUsername() != "bea" {
		t.Errorf("pending item = %v, %v; want the edited preview and bea as actor", item, err)
	}
	if _, err := fixture.svc.MarkActivityRead(fixture.owner, connect.NewRequest(&chatv1.MarkActivityReadRequest{Ids: []string{mention}})); err != nil {
		t.Fatal(err)
	}
	if pendingFor(ada, mention) {
		t.Error("a read mention is still pending")
	}
	second := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.owner) + " two"})
	deleted := itemFor(second.Id)
	if _, err := fixture.svc.DeleteMessage(fixture.bea, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: second.Id})); err != nil {
		t.Fatal(err)
	}
	if deleted == "" || pendingFor(ada, deleted) {
		t.Error("a deleted message's mention is still pending")
	}

	// A conversation's newer message has an item of its own, and the
	// older one is no longer pending beside it, so its retry sends
	// nothing. Once the newer is read the older, still unread, is the
	// newest again.
	dm, err := fixture.svc.OpenDirectMessage(fixture.bea, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{ada}}))
	if err != nil {
		t.Fatal(err)
	}
	dmID := dm.Msg.DirectMessage.Channel.Id
	mentionBeside := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.owner) + " beside"}).Id)
	older := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "hi"}).Id)
	newer := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "there"}).Id)
	if older == "" || newer == "" || older == newer || pendingFor(ada, older) || !pendingFor(ada, newer) {
		t.Errorf("older %q, newer %q: the newer alone should be pending", older, newer)
	}
	if !pendingFor(ada, mentionBeside) {
		t.Error("a mention stopped being pending when a conversation got a newer message")
	}

	// A reply in a thread there that ada is not in is a dm item too, with a
	// notification of its own: it sets aside an older reply in the same
	// thread, never the conversation's message, nor the other way around.
	alone := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "lost my keys"})
	newer = itemFor(alone.Id)
	replyOne := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "still looking", ThreadRootId: alone.Id}).Id)
	replyTwo := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "found them", ThreadRootId: alone.Id}).Id)
	if !pendingFor(ada, newer) || pendingFor(ada, replyOne) || !pendingFor(ada, replyTwo) {
		t.Errorf("a conversation's message pending %v, its thread's replies %v and %v; want true, false and true",
			pendingFor(ada, newer), pendingFor(ada, replyOne), pendingFor(ada, replyTwo))
	}
	older, newer = newer, itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "all good"}).Id)
	if pendingFor(ada, older) || !pendingFor(ada, newer) || !pendingFor(ada, replyTwo) {
		t.Error("a newer message in the conversation: want it and the thread's newest reply pending, the older message not")
	}

	// One also sent to the conversation is a message there: it sets aside
	// the conversation's older message and not the thread's reply.
	beside := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{
		ChannelId: dmID, Content: "both places", ThreadRootId: alone.Id, AlsoSendToChannel: true,
	}).Id)
	if pendingFor(ada, newer) || !pendingFor(ada, beside) || !pendingFor(ada, replyTwo) {
		t.Errorf("after a reply also sent to the conversation: older message pending %v, it %v, the thread's reply %v; want false, true, true",
			pendingFor(ada, newer), pendingFor(ada, beside), pendingFor(ada, replyTwo))
	}
	if item, err := fixture.svc.PendingActivity(ctx, ada, beside, placeKinds); err != nil || !item.GetInChannel() || item.GetThreadRootId() != alone.Id {
		t.Errorf("the also-sent reply's item = %v, %v; want it in the channel and the thread", item, err)
	}
	if item, err := fixture.svc.PendingActivity(ctx, ada, replyTwo, placeKinds); err != nil || item == nil || item.InChannel {
		t.Errorf("a reply kept in its thread = %v, %v; want it out of the channel", item, err)
	}

	// A thread's replies the same way, each thread on its own, and a
	// mention in the channel is never set aside by a later one.
	rootA := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "thread a"})
	rootB := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "thread b"})
	replyA := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "a one", ThreadRootId: rootA.Id}).Id)
	replyB := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "b one", ThreadRootId: rootB.Id}).Id)
	if replyA == "" || replyB == "" || !pendingFor(ada, replyA) || !pendingFor(ada, replyB) {
		t.Fatalf("thread replies %q and %q: each thread's only reply should be pending", replyA, replyB)
	}
	laterA := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "a two", ThreadRootId: rootA.Id}).Id)
	if laterA == "" || pendingFor(ada, replyA) || !pendingFor(ada, laterA) || !pendingFor(ada, replyB) {
		t.Errorf("after a second reply in one thread: want it and the other thread's reply pending, the first not")
	}
	earlier := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.owner) + " three"}).Id)
	later := itemFor(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.owner) + " four"}).Id)
	if !pendingFor(ada, earlier) || !pendingFor(ada, later) {
		t.Error("two mentions in a channel: both should be pending")
	}

	if _, err := fixture.svc.MarkActivityRead(fixture.owner, connect.NewRequest(&chatv1.MarkActivityReadRequest{Ids: []string{newer, beside}})); err != nil {
		t.Fatal(err)
	}
	if !pendingFor(ada, older) {
		t.Error("the older message's item is not pending once the newer ones are read")
	}
	newer = older
	if _, err := fixture.svc.SetChannelMuted(fixture.owner, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: dmID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	if pendingFor(ada, newer) {
		t.Error("an item muted since is still pending")
	}
}

// A place has one notification whatever its items' kinds: a direct
// message's and a thread reply's set each other aside in the conversation
// and in a thread, for a device that wants both, and a kind the device is
// never sent sets nothing aside.
func TestActivityPendingGoesByThePlaceNotTheKind(t *testing.T) {
	fixture := newCardsFixture(t)
	ctx := context.Background()
	// itemOf sends bea's message and gives ada's item for it.
	itemOf := func(wantKind string, message *chatv1.SendMessageRequest) string {
		t.Helper()
		message.ChannelId = fixture.dm
		sent := fixture.send(fixture.bea, message)
		var id, kind string
		if err := fixture.pool.QueryRow(ctx,
			`SELECT id, kind FROM activity_items WHERE user_id = $1 AND message_id = $2`, fixture.adaID, sent.Id).Scan(&id, &kind); err != nil {
			t.Fatal(err)
		}
		if kind != wantKind {
			t.Fatalf("%q is a %s item, want %s", message.Content, kind, wantKind)
		}
		return id
	}
	expect := func(step, itemID string, kinds []int32, want bool) {
		t.Helper()
		item, err := fixture.svc.PendingActivity(ctx, fixture.adaID, itemID, kinds)
		if err != nil {
			t.Fatal(err)
		}
		if (item != nil) != want {
			t.Errorf("%s: pending %v, want %v", step, item != nil, want)
		}
	}
	directMessages := []int32{int32(chatv1.ActivityKind_ACTIVITY_KIND_DM)}

	// In the conversation, ada in both threads.
	rootA := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "whose bike?"})
	rootB := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "and the helmet?"})
	kept := itemOf("thread_reply", &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: rootA.Id})
	plain := itemOf("dm", &chatv1.SendMessageRequest{Content: "hello"})
	expect("a message, nothing newer in the conversation", plain, placeKinds, true)
	first := itemOf("thread_reply", &chatv1.SendMessageRequest{Content: "mine too", ThreadRootId: rootA.Id, AlsoSendToChannel: true})
	expect("a message before an also-sent reply", plain, placeKinds, false)
	expect("the same, on a device with threads off", plain, directMessages, true)
	second := itemOf("thread_reply", &chatv1.SendMessageRequest{Content: "casey's", ThreadRootId: rootB.Id, AlsoSendToChannel: true})
	expect("an also-sent reply before another thread's", first, placeKinds, false)
	expect("the newest also-sent reply", second, placeKinds, true)
	later := itemOf("dm", &chatv1.SendMessageRequest{Content: "bye"})
	expect("an also-sent reply before a message", second, placeKinds, false)
	expect("the newest message", later, placeKinds, true)
	expect("a reply kept in its thread", kept, placeKinds, true)

	// In a thread of bea's own that ada joins partway, by being named.
	alone := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "lost my keys"})
	outside := itemOf("dm", &chatv1.SendMessageRequest{Content: "still looking", ThreadRootId: alone.Id})
	named := itemOf("mention", &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " seen them?", ThreadRootId: alone.Id})
	expect("a reply before a mention", outside, placeKinds, true)
	inside := itemOf("thread_reply", &chatv1.SendMessageRequest{Content: "found them", ThreadRootId: alone.Id})
	expect("a reply from before ada was in the thread", outside, placeKinds, false)
	expect("the thread's newest reply", inside, placeKinds, true)
	expect("a mention, its own notification", named, placeKinds, true)
}

// A reply in a thread muted since is not sent, so it sets nothing aside:
// the conversation's older message is still worth sending.
func TestActivityPendingIgnoresANewerReplyInAMutedThread(t *testing.T) {
	fixture := newCardsFixture(t)
	ctx := context.Background()
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "whose bike?"})
	plain := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "hello"})
	reply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{
		ChannelId: fixture.dm, Content: "mine", ThreadRootId: root.Id, AlsoSendToChannel: true,
	})
	pending := func(message *chatv1.Message) bool {
		t.Helper()
		var id string
		if err := fixture.pool.QueryRow(ctx,
			`SELECT id FROM activity_items WHERE user_id = $1 AND message_id = $2`, fixture.adaID, message.Id).Scan(&id); err != nil {
			t.Fatal(err)
		}
		item, err := fixture.svc.PendingActivity(ctx, fixture.adaID, id, placeKinds)
		if err != nil {
			t.Fatal(err)
		}
		return item != nil
	}
	if pending(plain) || !pending(reply) {
		t.Fatalf("before the mute: message pending %v, reply %v; want the reply alone", pending(plain), pending(reply))
	}
	if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	if !pending(plain) || pending(reply) {
		t.Errorf("after the mute: message pending %v, reply %v; want the message alone", pending(plain), pending(reply))
	}
}

// placeKinds is the kinds of a device that wants direct messages and
// thread replies, which share one notification per place.
var placeKinds = []int32{
	int32(chatv1.ActivityKind_ACTIVITY_KIND_DM), int32(chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY),
}
