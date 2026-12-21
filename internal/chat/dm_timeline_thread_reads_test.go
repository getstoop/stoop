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
// the conversation as a dm item, read when they read the conversation,
// and of a reply kept in the thread not at all.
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
	if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: group})); err != nil {
		t.Fatal(err)
	}
	if !fixture.itemRead(shown.Id) {
		t.Error("the shown reply's item is unread")
	}
	fixture.alerts(false, false, false)
}
