package chat_test

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/apierr/apierrtest"
)

// isRead reports whether ada's activity item is read.
func (fixture *cardsFixture) isRead(itemID string) bool {
	fixture.t.Helper()
	var read bool
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT read_at IS NOT NULL FROM activity_items WHERE id = $1`, itemID).Scan(&read); err != nil {
		fixture.t.Fatal(err)
	}
	return read
}

// expectRead checks that ada's items in read are read and those in
// unread are not.
func (fixture *cardsFixture) expectRead(what string, read, unread []string) {
	fixture.t.Helper()
	for _, id := range read {
		if !fixture.isRead(id) {
			fixture.t.Errorf("%s: item %s is unread, want it read", what, id)
		}
	}
	for _, id := range unread {
		if fixture.isRead(id) {
			fixture.t.Errorf("%s: item %s is read, want it unread (it came after the cutoff)", what, id)
		}
	}
}

// Mark all read with no tab and a cutoff reads the items up to it, the
// cutoff's own included, and leaves one that arrived after the list was
// drawn, which the badges still show. Without a cutoff it reads
// everything, as it always has.
func TestMarkActivityReadAllStopsAtTheCutoff(t *testing.T) {
	fixture := newCardsFixture(t)
	first := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " one"}).Id)
	cutoff := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " two"}).Id)
	after := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " three"}).Id)

	read := fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, UpToItemId: cutoff})
	fixture.expectRead("all up to the cutoff", []string{first, cutoff}, []string{after})
	if !read.ForYouAlert {
		t.Errorf("after all up to the cutoff: %+v, want for_you_alert for the mention after it", read)
	}

	read = fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	fixture.expectRead("all with no cutoff", []string{after}, nil)
	if read.ForYouAlert || read.ThreadsAlert || read.ThreadsUnread {
		t.Errorf("after all with no cutoff: %+v, want no flag", read)
	}
}

// A tab, or a section of For you, stops at the cutoff too.
func TestMarkActivityReadTabStopsAtTheCutoff(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	mention := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " hello"}).Id)
	reply := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "me", ThreadRootId: root.Id}).Id)
	laterMention := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " again"}).Id)
	laterReply := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "still me", ThreadRootId: root.Id}).Id)

	read := fixture.markRead(&chatv1.MarkActivityReadRequest{
		All: true, Tab: forYou, Section: chatv1.ActivitySection_ACTIVITY_SECTION_MENTIONS, UpToItemId: reply,
	})
	fixture.expectRead("Mentions and replies up to the cutoff", []string{mention}, []string{laterMention, reply, laterReply})
	if !read.ForYouAlert {
		t.Errorf("after Mentions and replies up to the cutoff: %+v, want for_you_alert", read)
	}

	read = fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads, UpToItemId: reply})
	fixture.expectRead("Threads up to the cutoff", []string{reply}, []string{laterReply})
	if !read.ThreadsUnread {
		t.Errorf("after Threads up to the cutoff: %+v, want threads_unread", read)
	}
}

// A card read by its key stops at the cutoff: the items after it stay,
// and only those read come back.
func TestMarkActivityReadCardsStopAtTheCutoff(t *testing.T) {
	fixture := newCardsFixture(t)
	first := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " one"}).Id)
	cutoff := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " two"}).Id)
	after := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " three"}).Id)
	key := "mentions:" + fixture.channelID + ":" + fixture.beaID + ":unread"

	read := fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{key}, UpToItemId: cutoff})
	fixture.expectRead("the card up to the cutoff", []string{first, cutoff}, []string{after})
	if got := strings.Join(read.ReadIds, " "); got != first+" "+cutoff && got != cutoff+" "+first {
		t.Errorf("read_ids = %v, want %s and %s", read.ReadIds, first, cutoff)
	}
	if !read.ForYouAlert {
		t.Errorf("after the card up to the cutoff: %+v, want for_you_alert", read)
	}
	if card := fixture.expect(forYou, key, strings.TrimSuffix(key, "unread")+"read")[0]; card.NewCount != 1 {
		t.Errorf("unread card = %+v, want the one mention after the cutoff", card)
	}
}

// Reading the direct messages up to a cutoff moves the conversation's
// marker no further than the messages whose items it read, and its
// thread's no further than the replies that marker passed in the
// timeline. A reply kept in the thread is Threads' and stays unread.
func TestMarkActivityReadConversationStopsAtTheCutoff(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "dinner?"})
	seenReply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "bread", ThreadRootId: root.Id, AlsoSendToChannel: true})
	seen := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes"})
	cutoff := fixture.itemOf(seen.Id)
	unseen := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "at eight"})
	unseenReply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "and wine", ThreadRootId: root.Id, AlsoSendToChannel: true})

	sub := fixture.bus.Subscribe("user:" + fixture.adaID)
	defer sub.Close()
	read := fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou, UpToItemId: cutoff})
	channels, threadReads := readEvents(t, sub)
	if len(channels) != 1 || channels[0].LastReadMessageId != seen.Id {
		t.Errorf("ChannelRead events = %v, want one at %s", channels, seen.Id)
	}
	if len(threadReads) != 1 || threadReads[0].LastReadMessageId != seenReply.Id {
		t.Errorf("ThreadRead events = %v, want one at %s", threadReads, seenReply.Id)
	}
	if conversation := fixture.conversation(fixture.dm); conversation.LastReadMessageId != seen.Id || conversation.UnreadCount != 2 {
		t.Errorf("conversation marker %s, unread %d; want %s and 2 (%s and the reply after it)", conversation.LastReadMessageId, conversation.UnreadCount, seen.Id, unseen.Id)
	}
	if got := fixture.threadMarker(root.Id); got != seenReply.Id {
		t.Errorf("thread marker = %s, want %s (not %s)", got, seenReply.Id, unseenReply.Id)
	}
	fixture.expectRead("For you up to the cutoff", []string{cutoff, fixture.itemOf(seenReply.Id)},
		[]string{fixture.itemOf(unseen.Id), fixture.itemOf(unseenReply.Id)})
	if !read.ForYouAlert {
		t.Errorf("after For you up to the cutoff: %+v, want for_you_alert", read)
	}
}

// A cutoff that is not an id is refused before anything is read.
func TestMarkActivityReadRefusesAMalformedCutoff(t *testing.T) {
	fixture := newCardsFixture(t)
	item := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " hello"}).Id)
	for _, cutoff := range []string{"nope", strings.ToUpper(item)} {
		_, err := fixture.svc.MarkActivityRead(fixture.ada, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true, UpToItemId: cutoff}))
		apierrtest.ExpectCode(t, err, connect.CodeInvalidArgument, cutoff)
	}
	fixture.expectRead("after refusals", nil, []string{item})
}

// The Direct messages section stops at the cutoff, and so does the
// conversation's marker it moves.
func TestMarkActivityReadDirectMessagesSectionStopsAtTheCutoff(t *testing.T) {
	fixture := newCardsFixture(t)
	seen := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes"})
	cutoff := fixture.itemOf(seen.Id)
	unseen := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "at eight"}).Id)

	read := fixture.markRead(&chatv1.MarkActivityReadRequest{
		All: true, Tab: forYou, Section: chatv1.ActivitySection_ACTIVITY_SECTION_DIRECT_MESSAGES, UpToItemId: cutoff,
	})
	fixture.expectRead("Direct messages up to the cutoff", []string{cutoff}, []string{unseen})
	if conversation := fixture.conversation(fixture.dm); conversation.LastReadMessageId != seen.Id || conversation.UnreadCount != 1 {
		t.Errorf("conversation marker %s, unread %d; want %s and 1", conversation.LastReadMessageId, conversation.UnreadCount, seen.Id)
	}
	if !read.ForYouAlert {
		t.Errorf("after Direct messages up to the cutoff: %+v, want for_you_alert", read)
	}
}

// A conversation's card and a thread's card, read by key, stop at the
// cutoff too.
func TestMarkActivityReadDMAndThreadCardsStopAtTheCutoff(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	dmSeen := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"}).Id)
	cutoff := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "me", ThreadRootId: root.Id}).Id)
	dmUnseen := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst again"}).Id)
	replyUnseen := fixture.itemOf(fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "still me", ThreadRootId: root.Id}).Id)

	read := fixture.markRead(&chatv1.MarkActivityReadRequest{
		CardKeys: []string{"dm:" + fixture.dm, "thread:" + root.Id}, UpToItemId: cutoff,
	})
	fixture.expectRead("the cards up to the cutoff", []string{dmSeen, cutoff}, []string{dmUnseen, replyUnseen})
	if len(read.ReadIds) != 2 {
		t.Errorf("read_ids = %v, want %s and %s", read.ReadIds, dmSeen, cutoff)
	}
	if !read.ForYouAlert || !read.ThreadsUnread {
		t.Errorf("after the cards up to the cutoff: %+v, want for_you_alert and threads_unread", read)
	}
}
