package chat_test

import (
	"context"
	"slices"
	"testing"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

// Reading a conversation reads its card and leaves a thread's there: a
// reply kept in the thread waits for the thread's marker, as in a space's
// channel, however far the conversation's has gone.
func TestReadingADirectMessageClearsItsCard(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes", ThreadRootId: root.Id})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: mentionOf(fixture.ada) + " ten?", ThreadRootId: root.Id})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: mentionOf(fixture.ada) + " what time?"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "hello?"})
	conversation, thread := "dm:"+fixture.dm, "thread:"+root.Id
	if card := fixture.expect(forYou, conversation)[0]; !card.Unread || card.NewCount != 2 {
		t.Fatalf("before reading = %+v, want 2 new", card)
	}
	if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fixture.dm})); err != nil {
		t.Fatal(err)
	}
	if card := fixture.expect(forYou, conversation)[0]; card.Unread || card.NewCount != 0 || card.ItemCount != 2 {
		t.Errorf("after reading the conversation = %+v, want its card read", card)
	}
	if card := fixture.expect(threads, thread)[0]; !card.Unread || card.NewCount != 2 {
		t.Errorf("after reading the conversation, the thread = %+v, want its 2 replies new", card)
	}
	fixture.alerts(false, true, true)
	if _, err := fixture.svc.MarkThreadRead(fixture.ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id})); err != nil {
		t.Fatal(err)
	}
	if card := fixture.expect(threads, thread)[0]; card.Unread {
		t.Errorf("after reading the thread = %+v, want its card read", card)
	}
	fixture.alerts(false, false, false)
}

// A thread's reply also sent to the conversation is in both, on the
// conversation's card, and either marker reads it.
func TestEitherMarkerReadsAReplyAlsoSentToTheConversation(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	key := "dm:" + fixture.dm
	for name, read := range map[string]func() error{
		"the conversation's": func() error {
			_, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fixture.dm}))
			return err
		},
		"the thread's": func() error {
			_, err := fixture.svc.MarkThreadRead(fixture.ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id}))
			return err
		},
	} {
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes", ThreadRootId: root.Id, AlsoSendToChannel: true})
		if card := fixture.expect(forYou, key)[0]; card.NewCount != 1 || card.Items[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY || !card.Items[0].InChannel {
			t.Errorf("before %s marker = %+v, want the reply new on the conversation's card", name, card)
		}
		fixture.expect(threads)
		if err := read(); err != nil {
			t.Fatal(err)
		}
		if card := fixture.expect(forYou, key)[0]; card.Unread {
			t.Errorf("after %s marker = %+v, want it read", name, card)
		}
	}
}

// In a space's channel a thread's reply also sent there is on the
// thread's card, and either marker reads it, for its reader alone. One
// kept in the thread waits for the thread's.
func TestEitherMarkerReadsAReplyAlsoSentToTheChannel(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	key := "thread:" + root.Id
	readChannel := func(who context.Context) {
		t.Helper()
		if _, err := fixture.svc.MarkChannelRead(who, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fixture.channelID})); err != nil {
			t.Fatal(err)
		}
	}
	readThread := func() {
		t.Helper()
		if _, err := fixture.svc.MarkThreadRead(fixture.ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id})); err != nil {
			t.Fatal(err)
		}
	}
	reply := func(content string, alsoSend bool) *chatv1.Message {
		t.Helper()
		return fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: content, ThreadRootId: root.Id, AlsoSendToChannel: alsoSend})
	}
	expectNew := func(step string, want int32) {
		t.Helper()
		if card := fixture.expect(threads, key)[0]; card.NewCount != want || card.Unread != (want > 0) {
			t.Errorf("%s: the thread's card = %+v, want %d new", step, card, want)
		}
		fixture.alerts(false, false, want > 0)
	}

	both := reply("mine", true)
	expectNew("a reply also sent to the channel", 1)
	var item string
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT id FROM activity_items WHERE user_id = $1 AND message_id = $2 AND kind = 'thread_reply'`, fixture.adaID, both.Id).Scan(&item); err != nil {
		t.Fatal(err)
	}
	pending := func() bool {
		t.Helper()
		got, err := fixture.svc.PendingActivity(context.Background(), fixture.adaID, item, []int32{int32(chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY)})
		if err != nil {
			t.Fatal(err)
		}
		return got != nil
	}
	if !pending() {
		t.Error("the unread reply has no push pending")
	}

	// casey has no part in the thread: no item, and a read of casey's
	// changes nothing of ada's.
	var caseys int
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM activity_items WHERE user_id = $1`, fixture.caseyID).Scan(&caseys); err != nil {
		t.Fatal(err)
	}
	if caseys != 0 {
		t.Errorf("casey, outside the thread, has %d items, want none", caseys)
	}
	readChannel(fixture.casey)
	expectNew("casey read the channel", 1)

	readChannel(fixture.ada)
	expectNew("ada read the channel", 0)
	if pending() {
		t.Error("the reply read in the channel still has a push pending")
	}

	reply("and the drill", true)
	readThread()
	expectNew("ada read the thread", 0)

	reply("in the shed", false)
	reply("come by, all", true)
	readChannel(fixture.ada)
	expectNew("the channel read, one reply kept in the thread", 1)
	readThread()
	expectNew("the thread read", 0)
}

// A muted thread writes nothing for a reply also sent to the channel. One
// from before the mute is read by the channel's marker all the same, as a
// mention there is, so an unmute does not bring it back as new.
func TestReadingTheChannelReadsAMutedThreadsAlsoSentReply(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	muteThread := func(muted bool) {
		t.Helper()
		if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: muted})); err != nil {
			t.Fatal(err)
		}
	}
	reply := func(content string) {
		t.Helper()
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: content, ThreadRootId: root.Id, AlsoSendToChannel: true})
	}
	reply("mine")
	muteThread(true)
	reply("still mine")
	fixture.expect(threads)
	fixture.alerts(false, false, false)
	if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fixture.channelID})); err != nil {
		t.Fatal(err)
	}
	muteThread(false)
	if card := fixture.expect(threads, "thread:"+root.Id)[0]; card.Unread || card.ItemCount != 1 {
		t.Errorf("after the unmute = %+v, want the one reply from before the mute, read", card)
	}
}

// A card carries five items and may stand for more; its key reads them
// all, on any kind of card, and nothing on a card that was not named.
func TestMarkActivityReadByCard(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	for range 8 {
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " again"})
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "and again", ThreadRootId: root.Id})
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	}
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " from casey"})
	conversation, thread := "dm:"+fixture.dm, "thread:"+root.Id
	stack := "mentions:" + fixture.channelID + ":" + fixture.beaID
	other := "mentions:" + fixture.channelID + ":" + fixture.caseyID + ":unread"
	cards := fixture.expect(forYou, other, conversation, stack+":unread")
	if card := cards[2]; card.NewCount != 8 || len(card.Items) != 5 {
		t.Fatalf("bea's stack = %d new, %d carried; want 8 and 5", card.NewCount, len(card.Items))
	}
	// read is the tab's card under a key.
	read := func(tab chatv1.ActivityTab, key string) *chatv1.ActivityCard {
		t.Helper()
		for _, card := range fixture.list(tab).Cards {
			if card.Key == key {
				return card
			}
		}
		t.Fatalf("%v has no card %s", tab, key)
		return nil
	}

	// Keys that name nothing read nothing.
	fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{
		"", "nonsense", "dm:not-an-id", "thread:" + fixture.channelID, stack + ":read", stack, "mentions:" + fixture.channelID + ":unread",
	}})
	fixture.expect(forYou, other, conversation, stack+":unread")
	fixture.alerts(true, false, true)

	fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{stack + ":unread"}})
	fixture.expect(forYou, other, conversation, stack+":read")
	if card := read(forYou, stack+":read"); card.ItemCount != 8 || card.NewCount != 0 {
		t.Errorf("bea's stack after reading its key = %d items, %d new; want all 8 read", card.ItemCount, card.NewCount)
	}
	if card := read(threads, thread); card.NewCount != 8 {
		t.Errorf("the thread after reading the stack = %d new, want its 8 untouched", card.NewCount)
	}

	// The other two kinds, in one call, with an item of casey's by id.
	casey := read(forYou, other)
	fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{conversation, thread}, Ids: []string{casey.Items[0].Id}})
	for tab, key := range map[chatv1.ActivityTab]string{forYou: conversation, threads: thread} {
		if card := read(tab, key); card.Unread || card.NewCount != 0 || card.ItemCount != 8 {
			t.Errorf("%s after reading its key = %+v, want all 8 read", key, card)
		}
	}
	fixture.alerts(false, false, false)
}

// MarkActivityRead tells the person's other tabs and devices when it was
// asked to read something, with what the badges now show.
func TestMarkActivityReadPublishesActivityRead(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " hello"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: root.Id})
	mention := fixture.expect(forYou, "mentions:"+fixture.channelID+":"+fixture.beaID+":unread")[0]
	sub := fixture.bus.Subscribe("user:" + fixture.adaID)
	defer sub.Close()
	others := fixture.bus.Subscribe("user:" + fixture.beaID)
	defer others.Close()
	heard := func(what string, forYouAlert, threadsUnread bool) {
		t.Helper()
		event := nextEvent(t, sub).GetActivityRead()
		if event == nil || event.ForYouAlert != forYouAlert || event.ThreadsAlert || event.ThreadsUnread != threadsUnread {
			t.Errorf("%s: event = %+v, want an ActivityRead with for_you_alert %v and threads_unread %v", what, event, forYouAlert, threadsUnread)
		}
	}

	// Only asking what the badges show says nothing.
	fixture.markRead(&chatv1.MarkActivityReadRequest{})
	noEvent(t, sub)

	fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " from casey"})
	nextActivityItem(t, sub)
	fixture.markRead(&chatv1.MarkActivityReadRequest{Ids: []string{mention.Items[0].Id}})
	heard("by id", true, true)
	fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{"thread:" + root.Id}})
	heard("by card", true, false)
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	heard("a tab", false, false)
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	heard("everything", false, false)
	noEvent(t, others)
}

// MarkActivityRead names the items a read by id or by card read, each
// once and only those that were unread, so a device can clear what it
// shows for them; a read of everything names none.
func TestMarkActivityReadReturnsWhatItRead(t *testing.T) {
	fixture := newCardsFixture(t)
	for range 8 {
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " again"})
	}
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " from casey"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	itemIDs := func(actorID string) []string {
		t.Helper()
		rows, err := fixture.pool.Query(context.Background(),
			`SELECT id::text FROM activity_items WHERE user_id = $1 AND actor_id = $2 AND space_id IS NOT NULL ORDER BY id`, fixture.adaID, actorID)
		if err != nil {
			t.Fatal(err)
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			t.Fatal(err)
		}
		return ids
	}
	stack, casey := itemIDs(fixture.beaID), itemIDs(fixture.caseyID)
	if len(stack) != 8 || len(casey) != 1 {
		t.Fatalf("bea's stack holds %d items and casey's card %d, want 8 and 1", len(stack), len(casey))
	}
	same := func(what string, got, want []string) {
		t.Helper()
		got = slices.Sorted(slices.Values(got))
		if !slices.Equal(got, want) {
			t.Errorf("%s: read_ids = %v, want %v", what, got, want)
		}
	}
	stackKey := "mentions:" + fixture.channelID + ":" + fixture.beaID + ":unread"

	if read := fixture.markRead(&chatv1.MarkActivityReadRequest{}); len(read.ReadIds) != 0 {
		t.Errorf("a call that reads nothing: read_ids = %v", read.ReadIds)
	}
	// One of the stack's by id, then the card: the seven still unread.
	same("by id", fixture.markRead(&chatv1.MarkActivityReadRequest{Ids: []string{stack[0], stack[0]}}).ReadIds, stack[:1])
	same("the rest of the card", fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{stackKey}}).ReadIds, stack[1:])
	same("the card again", fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{stackKey}}).ReadIds, nil)

	// All read: none named, though the conversation's item was read.
	if read := fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou}); len(read.ReadIds) != 0 || read.ForYouAlert {
		t.Errorf("Mark all read on a tab: read_ids = %v, for_you_alert %v; want none and false", read.ReadIds, read.ForYouAlert)
	}
}

// A card of eight unread items, read whole by its key, names all eight,
// and an id given with it is named once.
func TestMarkActivityReadByCardReturnsEveryItem(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	for range 8 {
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "and again", ThreadRootId: root.Id})
	}
	card := fixture.expect(threads, "thread:"+root.Id)[0]
	if card.NewCount != 8 || len(card.Items) != 5 {
		t.Fatalf("the thread's card = %d new, %d carried; want 8 and 5", card.NewCount, len(card.Items))
	}
	read := fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{card.Key}, Ids: []string{card.Items[0].Id}})
	if distinct := slices.Compact(slices.Sorted(slices.Values(read.ReadIds))); len(read.ReadIds) != 8 || len(distinct) != 8 || !slices.Contains(distinct, card.Items[0].Id) {
		t.Errorf("read_ids = %v, want the card's 8 items, each once", read.ReadIds)
	}
	if read := fixture.markRead(&chatv1.MarkActivityReadRequest{All: true}); len(read.ReadIds) != 0 {
		t.Errorf("Mark all read: read_ids = %v, want none", read.ReadIds)
	}
}
