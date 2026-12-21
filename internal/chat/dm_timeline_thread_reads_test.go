package chat_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/events"
)

// threadReadsOn is every ThreadRead on a topic until it goes quiet.
func threadReadsOn(sub *events.Subscription) []*realtimev1.ThreadRead {
	var reads []*realtimev1.ThreadRead
	for {
		select {
		case event := <-sub.Events():
			if read := event.GetThreadRead(); read != nil {
				reads = append(reads, read)
			}
		case <-time.After(200 * time.Millisecond):
			return reads
		}
	}
}

// itemRead says whether ada's item about a message is read.
func (fixture *cardsFixture) itemRead(messageID string) bool {
	fixture.t.Helper()
	var read bool
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT read_at IS NOT NULL FROM activity_items WHERE user_id = $1 AND message_id = $2`, fixture.adaID, messageID).Scan(&read); err != nil {
		fixture.t.Fatal(err)
	}
	return read
}

// The three ways ada's marker in a conversation moves past what bea
// sent: opening it, sending there, and Mark all read on For you.
var conversationReadPaths = map[string]func(fixture *cardsFixture, channelID string){
	"open": func(fixture *cardsFixture, channelID string) {
		fixture.t.Helper()
		if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: channelID})); err != nil {
			fixture.t.Fatal(err)
		}
	},
	"send": func(fixture *cardsFixture, channelID string) {
		fixture.t.Helper()
		fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: channelID, Content: "seen"})
	},
	"mark all read": func(fixture *cardsFixture, _ string) {
		fixture.t.Helper()
		fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	},
}

// In a pair, a reply also sent to the conversation is a thread_reply for
// the other person, and seeing it in the timeline reads it: the item,
// the thread's line and the thread's marker, which other devices hear of.
func TestConversationMarkerReadsAReplyItShowed(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	reply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes", ThreadRootId: root.Id, AlsoSendToChannel: true})
	if got := toldAbout(t, fixture.pool, reply.Id); got != "ada:thread_reply" {
		t.Errorf("told about a reply also sent to the pair = %q, want ada's thread_reply", got)
	}
	sub := fixture.bus.Subscribe("user:" + fixture.adaID)
	defer sub.Close()
	if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fixture.dm, MessageId: reply.Id})); err != nil {
		t.Fatal(err)
	}
	if !fixture.itemRead(reply.Id) {
		t.Error("the reply's item is unread")
	}
	if line := fixture.threadLine(fixture.dm, root.Id); line.UnreadCount != 0 || line.AtYou {
		t.Errorf("ada's thread line = %+v, want nothing unread", line)
	}
	if got := fixture.threadMarker(root.Id); got != reply.Id {
		t.Errorf("thread marker = %q, want %s", got, reply.Id)
	}
	if reads := threadReadsOn(sub); len(reads) != 1 || reads[0].RootMessageId != root.Id || reads[0].LastReadMessageId != reply.Id {
		t.Errorf("ThreadRead events = %v, want one at the reply", reads)
	}
	fixture.alerts(false, false, false)
}

// A thread's marker crosses only a leading run of replies the timeline
// showed, and stops before the first reply sent only to the thread.
// Whatever the run, an item about a shown reply is read, and one about a
// reply kept in the thread is not. Each way the conversation is read
// does the same.
func TestThreadMarkerCrossesOnlyShownReplies(t *testing.T) {
	for path, read := range conversationReadPaths {
		t.Run(path, func(t *testing.T) {
			// [thread-only T1, shown R2]: nothing moves; R2's item is read.
			fixture := newCardsFixture(t)
			root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
			kept := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "maybe", ThreadRootId: root.Id})
			shown := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes", ThreadRootId: root.Id, AlsoSendToChannel: true})
			fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "well?"})
			read(fixture, fixture.dm)
			if fixture.itemRead(kept.Id) || !fixture.itemRead(shown.Id) {
				t.Errorf("kept read %v, shown read %v; want false, true", fixture.itemRead(kept.Id), fixture.itemRead(shown.Id))
			}
			if got := fixture.threadMarker(root.Id); got != "" {
				t.Errorf("thread marker = %s, want none", got)
			}
			// The line counts both replies after its marker, the shown one too.
			if line := fixture.threadLine(fixture.dm, root.Id); line.UnreadCount != 2 || !line.AtYou {
				t.Errorf("line = %+v, want 2 unread, at you", line)
			}

			// [shown R1, thread-only T2, shown R3]: the marker stops at R1.
			fixture = newCardsFixture(t)
			root = fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
			first := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes", ThreadRootId: root.Id, AlsoSendToChannel: true})
			kept = fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "maybe", ThreadRootId: root.Id})
			third := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "at eight", ThreadRootId: root.Id, AlsoSendToChannel: true})
			fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "well?"})
			read(fixture, fixture.dm)
			if got := fixture.threadMarker(root.Id); got != first.Id {
				t.Errorf("thread marker = %q, want R1 %s", got, first.Id)
			}
			got := []bool{fixture.itemRead(first.Id), fixture.itemRead(kept.Id), fixture.itemRead(third.Id)}
			if !got[0] || got[1] || !got[2] {
				t.Errorf("R1, T2, R3 read = %v, want true, false, true", got)
			}
			if line := fixture.threadLine(fixture.dm, root.Id); line.UnreadCount != 2 || !line.AtYou {
				t.Errorf("line = %+v, want T2 and R3 unread, at you", line)
			}
		})
	}
}

// In a space a reply also sent to the channel waits for its thread, as
// it always has: the channel's marker leaves its thread_reply item and
// the thread's marker.
func TestSpaceChannelMarkerLeavesAShownReply(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	reply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: root.Id, AlsoSendToChannel: true})
	if got := toldAbout(t, fixture.pool, reply.Id); !strings.Contains(got, "ada:thread_reply") {
		t.Fatalf("told = %q, want ada's thread_reply", got)
	}
	if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fixture.channelID})); err != nil {
		t.Fatal(err)
	}
	if fixture.itemRead(reply.Id) {
		t.Error("the channel's marker read a thread_reply in a space")
	}
	if got := fixture.threadMarker(root.Id); got != "" {
		t.Errorf("thread marker = %s, want none", got)
	}
}

// In a group, someone not in the thread hears of a reply also sent to
// the conversation as a dm item, a message of the conversation's to
// them: it is on the conversation's card, Threads has no card for it,
// and the thread's line asks nothing of them. Reading the conversation
// reads it. Of a reply kept in the thread they hear nothing.
func TestGroupReaderOutsideTheThread(t *testing.T) {
	fixture := newCardsFixture(t)
	group := openDM(t, fixture.svc, fixture.bea, fixture.adaID, fixture.caseyID).Channel.Id
	root := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: group, Content: "dinner?"})
	kept := fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: group, Content: "maybe", ThreadRootId: root.Id})
	shown := fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: group, Content: "yes", ThreadRootId: root.Id, AlsoSendToChannel: true})
	if got := toldAbout(t, fixture.pool, kept.Id); strings.Contains(got, "ada:") {
		t.Errorf("told about a reply kept in the thread = %q, want ada left out", got)
	}
	if got := toldAbout(t, fixture.pool, shown.Id); !strings.Contains(got, "ada:dm") {
		t.Errorf("told about a reply also sent = %q, want ada's dm item", got)
	}
	if card := fixture.expect(forYou, "dm:"+group)[0]; !card.Unread || messageIDs(card) != idsOf(shown, root) {
		t.Errorf("ada's conversation card = %+v, want it to hold the shown reply and the root", card)
	}
	fixture.expect(threads)
	if line := fixture.threadLine(group, root.Id); line.Participating || line.UnreadCount != 0 || line.AtYou {
		t.Errorf("ada's thread line = %+v, want her outside it, nothing counted", line)
	}
	fixture.alerts(true, false, false)
	if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: group})); err != nil {
		t.Fatal(err)
	}
	if !fixture.itemRead(shown.Id) {
		t.Error("the shown reply's item is unread")
	}
	fixture.alerts(false, false, false)
}

// In the same group, someone in the thread hears of a reply also sent to
// the conversation as a thread_reply: the thread's card on Threads is
// red, and so is its line.
func TestGroupReaderInTheThread(t *testing.T) {
	fixture := newCardsFixture(t)
	group := openDM(t, fixture.svc, fixture.bea, fixture.adaID, fixture.caseyID).Channel.Id
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: group, Content: "dinner?"})
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: group, Content: "maybe", ThreadRootId: root.Id})
	shown := fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: group, Content: "yes", ThreadRootId: root.Id, AlsoSendToChannel: true})
	if got := toldAbout(t, fixture.pool, shown.Id); !strings.Contains(got, "ada:thread_reply") || !strings.Contains(got, "bea:dm") {
		t.Errorf("told about a reply also sent = %q, want ada's thread_reply and bea's dm", got)
	}
	fixture.expect(forYou)
	card := fixture.expect(threads, "thread:"+root.Id)[0]
	line := fixture.threadLine(group, root.Id)
	if !card.AtYou || !line.Participating || line.UnreadCount != 2 || !line.AtYou {
		t.Errorf("card at_you %v, line %+v; want both at you, the line counting 2", card.AtYou, line)
	}
	fixture.alerts(false, true, true)
}

// openTo moves ada's marker in a conversation to a message.
func (fixture *cardsFixture) openTo(channelID, messageID string) {
	fixture.t.Helper()
	if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: channelID, MessageId: messageID})); err != nil {
		fixture.t.Fatal(err)
	}
}

// reply is a reply by who in a thread of the pair's conversation, also
// sent to it when shown.
func (fixture *cardsFixture) reply(who context.Context, rootID, content string, shown bool) *chatv1.Message {
	fixture.t.Helper()
	return fixture.send(who, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: content, ThreadRootId: rootID, AlsoSendToChannel: shown})
}

// The run's edges: a marker moved in two steps moves the thread's twice;
// a root older than where the conversation's marker was is no bound; and
// the reader's own reply or a deleted reply kept in the thread does not
// break the run, as the line does not count them.
func TestShownRunEdges(t *testing.T) {
	t.Run("two steps", func(t *testing.T) {
		fixture := newCardsFixture(t)
		root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
		first := fixture.reply(fixture.bea, root.Id, "yes", true)
		second := fixture.reply(fixture.bea, root.Id, "at eight", true)
		fixture.openTo(fixture.dm, first.Id)
		if got := fixture.threadMarker(root.Id); got != first.Id {
			t.Errorf("after the first step thread marker = %q, want %s", got, first.Id)
		}
		fixture.openTo(fixture.dm, second.Id)
		if got := fixture.threadMarker(root.Id); got != second.Id {
			t.Errorf("after the second step thread marker = %q, want %s", got, second.Id)
		}
	})
	t.Run("old root", func(t *testing.T) {
		fixture := newCardsFixture(t)
		root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
		later := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "hm"})
		fixture.openTo(fixture.dm, later.Id)
		reply := fixture.reply(fixture.bea, root.Id, "yes", true)
		fixture.openTo(fixture.dm, reply.Id)
		if got := fixture.threadMarker(root.Id); got != reply.Id {
			t.Errorf("thread marker = %q, want %s", got, reply.Id)
		}
	})
	t.Run("own reply", func(t *testing.T) {
		fixture := newCardsFixture(t)
		root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
		fixture.reply(fixture.bea, root.Id, "yes", true)
		fixture.reply(fixture.ada, root.Id, "good", false)
		last := fixture.reply(fixture.bea, root.Id, "at eight", true)
		// Behind the service's back: her own reply moved her marker to it.
		if _, err := fixture.pool.Exec(context.Background(), `DELETE FROM thread_reads WHERE user_id = $1`, fixture.adaID); err != nil {
			t.Fatal(err)
		}
		fixture.openTo(fixture.dm, last.Id)
		if got := fixture.threadMarker(root.Id); got != last.Id {
			t.Errorf("thread marker = %q, want %s across her own reply", got, last.Id)
		}
	})
	t.Run("deleted reply", func(t *testing.T) {
		fixture := newCardsFixture(t)
		root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
		fixture.reply(fixture.bea, root.Id, "yes", true)
		gone := fixture.reply(fixture.bea, root.Id, "oops", false)
		if _, err := fixture.svc.DeleteMessage(fixture.bea, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: gone.Id})); err != nil {
			t.Fatal(err)
		}
		last := fixture.reply(fixture.bea, root.Id, "at eight", true)
		fixture.openTo(fixture.dm, last.Id)
		if got := fixture.threadMarker(root.Id); got != last.Id {
			t.Errorf("thread marker = %q, want %s across the deleted reply", got, last.Id)
		}
		if line := fixture.threadLine(fixture.dm, root.Id); line.UnreadCount != 0 {
			t.Errorf("line = %+v, want nothing unread", line)
		}
	})
}

// A reply kept in the thread by someone the reader has since blocked
// still breaks the run: the line still counts it.
func TestShownRunStopsAtABlockedAuthorsReply(t *testing.T) {
	fixture := newCardsFixture(t)
	group := openDM(t, fixture.svc, fixture.bea, fixture.adaID, fixture.caseyID).Channel.Id
	send := func(who context.Context, rootID, content string, shown bool) *chatv1.Message {
		t.Helper()
		return fixture.send(who, &chatv1.SendMessageRequest{ChannelId: group, Content: content, ThreadRootId: rootID, AlsoSendToChannel: shown})
	}
	root := send(fixture.bea, "", "dinner?", false)
	first := send(fixture.bea, root.Id, "yes", true)
	send(fixture.casey, root.Id, "no", false)
	last := send(fixture.bea, root.Id, "at eight", true)
	if _, err := fixture.svc.BlockUser(fixture.ada, connect.NewRequest(&chatv1.BlockUserRequest{UserId: fixture.caseyID})); err != nil {
		t.Fatal(err)
	}
	fixture.openTo(group, last.Id)
	if got := fixture.threadMarker(root.Id); got != first.Id {
		t.Errorf("thread marker = %q, want %s, stopped before the blocked author's reply", got, first.Id)
	}
}

// A run the conversation's marker passed while a reply kept in the
// thread was unread is closed from the thread's side: reading the
// thread as far as that reply goes on across the shown replies after it.
func TestThreadReadContinuesAcrossShownReplies(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	kept := fixture.reply(fixture.bea, root.Id, "maybe", false)
	fixture.reply(fixture.bea, root.Id, "yes", true)
	last := fixture.reply(fixture.bea, root.Id, "at eight", true)
	fixture.openTo(fixture.dm, last.Id)
	if got := fixture.threadMarker(root.Id); got != "" {
		t.Fatalf("thread marker = %q, want none while the kept reply is unread", got)
	}
	read, err := fixture.svc.MarkThreadRead(fixture.ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id, ReplyId: kept.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if read.Msg.LastReadMessageId != last.Id || fixture.threadMarker(root.Id) != last.Id {
		t.Errorf("thread marker = %q (answered %q), want %s", fixture.threadMarker(root.Id), read.Msg.LastReadMessageId, last.Id)
	}
	if line := fixture.threadLine(fixture.dm, root.Id); line.UnreadCount != 0 || line.AtYou {
		t.Errorf("line = %+v, want nothing unread", line)
	}
	fixture.alerts(false, false, false)
}

// A conversation's read and its thread's read by the same person share
// the channel row, so they run at once, and both write the thread's
// marker and the reply's item: they take them in the same order, so one
// waits for the other rather than deadlocking. The test holds the
// thread's marker row, queues the thread's read on it and then the
// conversation's, and lets them go: in the other order the
// conversation's read would hold the item the thread's read needs.
func TestConversationAndThreadReadsDoNotDeadlock(t *testing.T) {
	fixture := newCardsFixture(t)
	ctx := context.Background()
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	reply := fixture.reply(fixture.bea, root.Id, "yes", true)
	fixture.setMarker(`INSERT INTO thread_reads (user_id, root_message_id, last_read_message_id) VALUES ($1, $2, $3)`, root.Id, root.Id)
	blocker, err := fixture.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = blocker.Rollback(ctx) }()
	if _, err := blocker.Exec(ctx, `SELECT 1 FROM thread_reads WHERE user_id = $1 AND root_message_id = $2 FOR UPDATE`, fixture.adaID, root.Id); err != nil {
		t.Fatal(err)
	}
	waiting := func(want int) {
		t.Helper()
		deadline := time.Now().Add(10 * time.Second)
		for {
			var count int
			if err := fixture.pool.QueryRow(ctx,
				`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&count); err != nil {
				t.Fatal(err)
			}
			if count >= want {
				return
			}
			if time.Now().After(deadline) {
				t.Fatalf("%d transactions waiting on a lock, want %d", count, want)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	threadRead := make(chan error, 1)
	go func() {
		_, err := fixture.svc.MarkThreadRead(fixture.ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id, ReplyId: reply.Id}))
		threadRead <- err
	}()
	waiting(1)
	channelRead := make(chan error, 1)
	go func() {
		_, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fixture.dm, MessageId: reply.Id}))
		channelRead <- err
	}()
	waiting(2)
	if err := blocker.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-threadRead; err != nil {
		t.Errorf("thread read: %v", err)
	}
	if err := <-channelRead; err != nil {
		t.Errorf("conversation read: %v", err)
	}
	if !fixture.itemRead(reply.Id) || fixture.threadMarker(root.Id) != reply.Id {
		t.Errorf("item read %v, thread marker %q; want read and %s", fixture.itemRead(reply.Id), fixture.threadMarker(root.Id), reply.Id)
	}
}
