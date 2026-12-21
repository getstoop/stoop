package chat_test

import (
	"context"
	"slices"
	"testing"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

// STOOP-738: a mention in a conversation's thread waits for its thread.
// Reading the conversation, by opening it or by sending there, reads the
// timeline's items and not the thread's, as in a space's channel; opening
// the thread reads it.
func TestReadingADirectMessageLeavesItsThreads(t *testing.T) {
	for _, how := range []string{"open", "send"} {
		t.Run(how, func(t *testing.T) {
			fixture := newCardsFixture(t)
			root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
			named := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: mentionOf(fixture.ada) + " ten?", ThreadRootId: root.Id})
			fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "hello?"})
			conversation, thread := "dm:"+fixture.dm, "thread:"+root.Id
			if card := fixture.expect(forYou, conversation)[0]; !card.Unread || card.NewCount != 1 {
				t.Fatalf("before reading = %+v, want the timeline's 1 new", card)
			}
			if card := fixture.expect(threads, thread)[0]; !card.Unread || !card.AtYou || messageIDs(card) != named.Id {
				t.Fatalf("before reading = %+v, want the thread's mention, at you", card)
			}
			switch how {
			case "open":
				if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fixture.dm})); err != nil {
					t.Fatal(err)
				}
			case "send":
				fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "on my way"})
			}
			if card := fixture.expect(forYou, conversation)[0]; card.Unread {
				t.Errorf("after reading the conversation = %+v, want its card read", card)
			}
			if card := fixture.expect(threads, thread)[0]; !card.Unread || !card.AtYou || card.NewCount != 1 {
				t.Errorf("after reading the conversation = %+v, want the thread's mention still unread", card)
			}
			fixture.alerts(false, true, true)
			if _, err := fixture.svc.MarkThreadRead(fixture.ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id})); err != nil {
				t.Fatal(err)
			}
			if card := fixture.expect(threads, thread)[0]; card.Unread || card.AtYou {
				t.Errorf("after reading the thread = %+v, want the card read", card)
			}
			fixture.alerts(false, false, false)
		})
	}
}

// In a conversation as in a space, For you and Threads never read each
// other's items, by tab, by section or by card key.
func TestDirectMessageTabsReadApart(t *testing.T) {
	setUp := func(t *testing.T) (*cardsFixture, string, string) {
		t.Helper()
		fixture := newCardsFixture(t)
		root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes", ThreadRootId: root.Id})
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "hello?"})
		fixture.alerts(true, true, true)
		return fixture, "dm:" + fixture.dm, "thread:" + root.Id
	}
	directMessages := chatv1.ActivitySection_ACTIVITY_SECTION_DIRECT_MESSAGES
	for _, read := range []struct {
		name    string
		req     func(conversation, thread string) *chatv1.MarkActivityReadRequest
		forYou  bool
		threads bool
	}{
		{"For you", func(string, string) *chatv1.MarkActivityReadRequest {
			return &chatv1.MarkActivityReadRequest{All: true, Tab: forYou}
		}, false, true},
		{"Direct messages", func(string, string) *chatv1.MarkActivityReadRequest {
			return &chatv1.MarkActivityReadRequest{All: true, Tab: forYou, Section: directMessages}
		}, false, true},
		{"the conversation's card", func(conversation, _ string) *chatv1.MarkActivityReadRequest {
			return &chatv1.MarkActivityReadRequest{CardKeys: []string{conversation}}
		}, false, true},
		{"Threads", func(string, string) *chatv1.MarkActivityReadRequest {
			return &chatv1.MarkActivityReadRequest{All: true, Tab: threads}
		}, true, false},
		{"the thread's card", func(_, thread string) *chatv1.MarkActivityReadRequest {
			return &chatv1.MarkActivityReadRequest{CardKeys: []string{thread}}
		}, true, false},
	} {
		t.Run(read.name, func(t *testing.T) {
			fixture, conversation, thread := setUp(t)
			fixture.markRead(read.req(conversation, thread))
			fixture.alerts(read.forYou, read.threads, read.threads)
		})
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
