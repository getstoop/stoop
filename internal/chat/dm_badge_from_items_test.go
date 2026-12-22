package chat_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// A conversation's unread count on Messages is the reader's unread
// activity items there, its threads' included, not its read marker's
// count (docs/architecture/messaging.md → Alert counts).

// unreadFor is a conversation's unread count on who's Messages list.
func (fixture *cardsFixture) unreadFor(who context.Context, channelID string) int32 {
	fixture.t.Helper()
	list, err := fixture.svc.ListDirectMessages(who, connect.NewRequest(&chatv1.ListDirectMessagesRequest{}))
	if err != nil {
		fixture.t.Fatal(err)
	}
	for _, conversation := range list.Msg.DirectMessages {
		if conversation.Channel.Id == channelID {
			return conversation.Channel.UnreadCount
		}
	}
	fixture.t.Fatalf("conversation %s not listed", channelID)
	return 0
}

// The operator's example: five unread in the timeline (dm items) and
// three in a thread (thread_reply items) show eight. Mark all read on For you leaves the thread's three
// and moves only the conversation's marker; on Threads it leaves none
// and moves only the thread's.
func TestMessagesCountsTimelineAndThreads(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	var timeline, replies []*chatv1.Message
	for range 5 {
		timeline = append(timeline, fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "news"}))
	}
	for range 3 {
		replies = append(replies, fixture.reply(fixture.bea, root.Id, "about saturday", false))
	}
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 8 {
		t.Fatalf("unread = %d, want 8", got)
	}
	if got := fixture.conversation(fixture.dm).LastReadMessageId; got != root.Id {
		t.Errorf("conversation marker = %s, want her own root %s", got, root.Id)
	}

	sub := fixture.bus.Subscribe("user:" + fixture.adaID)
	defer sub.Close()
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	channels, threadReads := readEvents(t, sub)
	newest := timeline[len(timeline)-1].Id
	if len(channels) != 1 || channels[0].ChannelId != fixture.dm || channels[0].LastReadMessageId != newest {
		t.Errorf("For you: ChannelRead events = %v, want one at %s", channels, newest)
	}
	if len(threadReads) != 0 {
		t.Errorf("For you: ThreadRead events = %v, want none", threadReads)
	}
	if conversation := fixture.conversation(fixture.dm); conversation.UnreadCount != 3 || conversation.LastReadMessageId != newest {
		t.Errorf("after For you: unread %d, marker %s; want 3 and %s", conversation.UnreadCount, conversation.LastReadMessageId, newest)
	}
	if got := fixture.threadMarker(root.Id); got != "" {
		t.Errorf("after For you: thread marker = %s, want none", got)
	}

	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads})
	channels, threadReads = readEvents(t, sub)
	last := replies[len(replies)-1].Id
	if len(channels) != 0 {
		t.Errorf("Threads: ChannelRead events = %v, want none", channels)
	}
	if len(threadReads) != 1 || threadReads[0].RootMessageId != root.Id || threadReads[0].LastReadMessageId != last || threadReads[0].ChannelId != fixture.dm || threadReads[0].SpaceId != "" {
		t.Errorf("Threads: ThreadRead events = %v, want one for the thread at %s", threadReads, last)
	}
	if conversation := fixture.conversation(fixture.dm); conversation.UnreadCount != 0 || conversation.LastReadMessageId != newest {
		t.Errorf("after Threads: unread %d, marker %s; want 0 and %s", conversation.UnreadCount, conversation.LastReadMessageId, newest)
	}
	if got := fixture.threadMarker(root.Id); got != last {
		t.Errorf("after Threads: thread marker = %s, want %s", got, last)
	}
	fixture.alerts(false, false, false)
}

// A reply kept in a group's thread counts for the people in the thread
// and whoever it names, and for no other member.
func TestGroupThreadReplyCountsForItsPeople(t *testing.T) {
	fixture := newCardsFixture(t)
	group := openDM(t, fixture.svc, fixture.ada, fixture.beaID, fixture.caseyID).Channel.Id
	root := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: group, Content: "who's driving?"})
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: group, Content: "me", ThreadRootId: root.Id})
	if got := fixture.unreadFor(fixture.bea, group); got != 1 {
		t.Errorf("bea, whose root it is: unread %d, want 1", got)
	}
	if got := fixture.unreadFor(fixture.ada, group); got != 1 {
		t.Errorf("ada, outside the thread: unread %d, want 1 (the root alone)", got)
	}
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: group, Content: "room for " + mentionOf(fixture.ada), ThreadRootId: root.Id})
	if got := fixture.unreadFor(fixture.ada, group); got != 2 {
		t.Errorf("ada, named in a reply: unread %d, want 2", got)
	}
	if got := fixture.unreadFor(fixture.bea, group); got != 2 {
		t.Errorf("bea: unread %d, want 2", got)
	}
	if got := fixture.unreadFor(fixture.casey, group); got != 1 {
		t.Errorf("casey, who wrote the replies: unread %d, want 1 (the root)", got)
	}

	// A reply also sent to the group is a dm item for a member outside
	// the thread: a conversation message to them, on For you's card. It
	// counts, and Threads leaves it: reading Threads reads ada's mention
	// and moves that thread's marker, but not the other thread's, which
	// is not hers.
	other := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: group, Content: "anyone else?"})
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: group, Content: "also here", ThreadRootId: other.Id, AlsoSendToChannel: true})
	if got := fixture.unreadFor(fixture.ada, group); got != 4 {
		t.Errorf("ada, after a reply sent to the group: unread %d, want 4", got)
	}
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads})
	if got := fixture.threadMarker(other.Id); got != "" {
		t.Errorf("ada's marker in a thread she is not in = %s, want none", got)
	}
	if got := fixture.threadMarker(root.Id); got == "" {
		t.Error("ada's marker in the thread that named her did not move")
	}
	if got := fixture.unreadFor(fixture.ada, group); got != 3 {
		t.Errorf("ada, after Threads: unread %d, want 3 (the two roots and the reply sent to the group)", got)
	}
	// Reading the conversation's card with a thread's card reads the dm
	// item and moves no thread marker for it.
	fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{"dm:" + group, "thread:" + other.Id}})
	if got := fixture.threadMarker(other.Id); got != "" {
		t.Errorf("after the cards: ada's marker in a thread she is not in = %s, want none", got)
	}
	if got := fixture.unreadFor(fixture.ada, group); got != 0 {
		t.Errorf("ada, after the cards: unread %d, want 0", got)
	}
}

// What follows from counting items rather than messages: a person's own
// post through a token adds nothing for them, and their notes count only
// delivered reminders.
func TestOwnPostsCountNothing(t *testing.T) {
	fixture := newCardsFixture(t)
	token := fixture.asToken(authctx.DMsPost, authctx.DMsRead)
	if _, err := fixture.svc.SendMessage(token, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "from a script"})); err != nil {
		t.Fatal(err)
	}
	if conversation := fixture.conversation(fixture.dm); conversation.UnreadCount != 0 || conversation.LastReadMessageId != "" {
		t.Errorf("after her token's post: unread %d, marker %q; want 0 and no marker", conversation.UnreadCount, conversation.LastReadMessageId)
	}

	notes := openDM(t, fixture.svc, fixture.ada).Channel.Id
	fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: notes, Content: "milk"})
	if _, err := fixture.svc.SendMessage(token, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: notes, Content: "eggs"})); err != nil {
		t.Fatal(err)
	}
	if got := fixture.unreadFor(fixture.ada, notes); got != 0 {
		t.Errorf("notes after her own posts: unread %d, want 0", got)
	}
	if _, err := fixture.svc.CreateReminder(fixture.ada, connect.NewRequest(&chatv1.CreateReminderRequest{
		ChannelId: notes, Text: "call the plumber", Preset: chatv1.ReminderPreset_REMINDER_PRESET_IN_20_MINUTES,
	})); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.DeliverReminders(context.Background(), time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if got := fixture.unreadFor(fixture.ada, notes); got != 1 {
		t.Errorf("notes after a delivered reminder: unread %d, want 1", got)
	}
}

// A mute counts nothing: a muted conversation shows nothing however many
// items wait in it, a muted thread adds nothing, a reply from a muted
// thread also sent to the conversation is not counted, and unmuting
// brings back nothing that arrived meanwhile.
func TestMutesCountNothing(t *testing.T) {
	fixture := newCardsFixture(t)
	mute := func(muted bool) {
		t.Helper()
		if _, err := fixture.svc.SetChannelMuted(fixture.ada, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: fixture.dm, Muted: muted})); err != nil {
			t.Fatal(err)
		}
	}
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "before"})
	mute(true)
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 0 {
		t.Errorf("muted, with an item from before: unread %d, want 0", got)
	}
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "during"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "during, again"})
	mute(false)
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 1 {
		t.Errorf("unmuted: unread %d, want 1 (what came before the mute)", got)
	}

	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "plans?"})
	fixture.reply(fixture.bea, root.Id, "kept in the thread", false)
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 1 {
		t.Errorf("after the reply: unread %d, want 1 (her own post read the rest)", got)
	}
	if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 0 {
		t.Errorf("thread muted: unread %d, want 0", got)
	}
	fixture.reply(fixture.bea, root.Id, "also in the timeline", true)
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 0 {
		t.Errorf("a muted thread's reply sent to the conversation: unread %d, want 0", got)
	}
}

// A deleted message takes its item with it, a root kept as its thread's
// placeholder included, so it stops counting.
func TestDeletedPlaceholderCountsNothing(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	fixture.reply(fixture.bea, root.Id, "or sunday", false)
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 2 {
		t.Fatalf("unread = %d, want 2", got)
	}
	if _, err := fixture.svc.DeleteMessage(fixture.bea, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: root.Id})); err != nil {
		t.Fatal(err)
	}
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 1 {
		t.Errorf("after the root is deleted to a placeholder: unread %d, want 1 (the reply)", got)
	}
}

// Mark all read on Threads with a cutoff moves a conversation's thread
// marker to the newest reply whose item it read, and no further; a
// space's thread has its item read and its marker left where it was.
func TestMarkThreadsReadStopsAtTheCutoff(t *testing.T) {
	fixture := newCardsFixture(t)
	spaceRoot := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "lunch?"})
	spaceReply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "yes", ThreadRootId: spaceRoot.Id})
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	seen := fixture.reply(fixture.bea, root.Id, "maybe", false)
	unseen := fixture.reply(fixture.bea, root.Id, "yes", false)

	sub := fixture.bus.Subscribe("user:" + fixture.adaID)
	defer sub.Close()
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads, UpToItemId: fixture.itemOf(seen.Id)})
	_, threadReads := readEvents(t, sub)
	if len(threadReads) != 1 || threadReads[0].RootMessageId != root.Id || threadReads[0].LastReadMessageId != seen.Id {
		t.Errorf("ThreadRead events = %v, want one for the conversation's thread at %s", threadReads, seen.Id)
	}
	if got := fixture.threadMarker(root.Id); got != seen.Id {
		t.Errorf("conversation's thread marker = %s, want %s (not %s)", got, seen.Id, unseen.Id)
	}
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 1 {
		t.Errorf("unread = %d, want 1 (the reply after the cutoff)", got)
	}
	if !fixture.itemRead(spaceReply.Id) {
		t.Error("the space thread's item is unread")
	}
	if got := fixture.threadMarker(spaceRoot.Id); got != "" {
		t.Errorf("space thread marker = %s, want none", got)
	}
}

// Reading a thread's card by its key moves the thread's marker in a
// conversation as Mark all read on Threads does, and leaves a space
// thread's marker alone.
func TestThreadCardReadMovesAConversationsThreadMarker(t *testing.T) {
	fixture := newCardsFixture(t)
	spaceRoot := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "lunch?"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "yes", ThreadRootId: spaceRoot.Id})
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	reply := fixture.reply(fixture.bea, root.Id, "yes", false)

	sub := fixture.bus.Subscribe("user:" + fixture.adaID)
	defer sub.Close()
	fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{"thread:" + root.Id, "thread:" + spaceRoot.Id}})
	_, threadReads := readEvents(t, sub)
	if len(threadReads) != 1 || threadReads[0].RootMessageId != root.Id || threadReads[0].LastReadMessageId != reply.Id {
		t.Errorf("ThreadRead events = %v, want one for the conversation's thread at %s", threadReads, reply.Id)
	}
	if got := fixture.threadMarker(root.Id); got != reply.Id {
		t.Errorf("conversation's thread marker = %s, want %s", got, reply.Id)
	}
	if got := fixture.threadMarker(spaceRoot.Id); got != "" {
		t.Errorf("space thread marker = %s, want none", got)
	}
	if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 0 {
		t.Errorf("unread = %d, want 0", got)
	}
}

// Mark all read on Threads and a MarkThreadRead of the same person in a
// conversation write the thread's marker and its reply's item. Mark all
// read reads the items before it moves the marker, so it holds the
// conversation's row against the thread's read for the whole of it. The
// test holds the thread's marker row, queues the thread's read on it
// and then Mark all read, and lets them go: without the conversation's
// row Mark all read would hold the item the thread's read waits for
// while it waits for the marker.
func TestMarkThreadsReadAndThreadReadDoNotDeadlock(t *testing.T) {
	fixture := newCardsFixture(t)
	ctx := context.Background()
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	reply := fixture.reply(fixture.bea, root.Id, "yes", false)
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
	markAll := make(chan error, 1)
	go func() {
		_, err := fixture.svc.MarkActivityRead(fixture.ada, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true, Tab: threads}))
		markAll <- err
	}()
	waiting(2)
	if err := blocker.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-threadRead; err != nil {
		t.Errorf("thread read: %v", err)
	}
	if err := <-markAll; err != nil {
		t.Errorf("Mark all read on Threads: %v", err)
	}
	if !fixture.itemRead(reply.Id) || fixture.threadMarker(root.Id) != reply.Id {
		t.Errorf("item read %v, thread marker %q; want read and %s", fixture.itemRead(reply.Id), fixture.threadMarker(root.Id), reply.Id)
	}
}

// A read of a conversation's thread in Activity moves its marker as
// MarkThreadRead does, on across the replies the timeline already
// showed. R1 is kept in the thread, R2 is also sent to the conversation;
// opening the conversation reads R2 but leaves the thread's marker
// before R1; reading R1 in Activity then carries the marker past R2, so
// the thread line counts nothing, whether by the Threads tab, the
// thread's card or with a cutoff at R1.
func TestActivityThreadReadCrossesShownReplies(t *testing.T) {
	for name, read := range map[string]func(fixture *cardsFixture, rootID, firstID string) *chatv1.MarkActivityReadRequest{
		"threads tab": func(*cardsFixture, string, string) *chatv1.MarkActivityReadRequest {
			return &chatv1.MarkActivityReadRequest{All: true, Tab: threads}
		},
		"thread card": func(_ *cardsFixture, rootID, _ string) *chatv1.MarkActivityReadRequest {
			return &chatv1.MarkActivityReadRequest{CardKeys: []string{"thread:" + rootID}}
		},
		"cutoff": func(fixture *cardsFixture, _, firstID string) *chatv1.MarkActivityReadRequest {
			return &chatv1.MarkActivityReadRequest{All: true, Tab: threads, UpToItemId: fixture.itemOf(firstID)}
		},
	} {
		t.Run(name, func(t *testing.T) {
			fixture := newCardsFixture(t)
			root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
			first := fixture.reply(fixture.bea, root.Id, "kept in the thread", false)
			second := fixture.reply(fixture.bea, root.Id, "also in the timeline", true)
			fixture.openTo(fixture.dm, second.Id)
			if got := fixture.threadMarker(root.Id); got >= first.Id {
				t.Fatalf("after opening: thread marker = %s, want before %s", got, first.Id)
			}

			sub := fixture.bus.Subscribe("user:" + fixture.adaID)
			defer sub.Close()
			fixture.markRead(read(fixture, root.Id, first.Id))
			_, threadReads := readEvents(t, sub)
			if len(threadReads) != 1 || threadReads[0].LastReadMessageId != second.Id {
				t.Errorf("ThreadRead events = %v, want one at %s", threadReads, second.Id)
			}
			if got := fixture.threadMarker(root.Id); got != second.Id {
				t.Errorf("thread marker = %s, want %s", got, second.Id)
			}
			if line := fixture.threadLine(fixture.dm, root.Id); line.UnreadCount != 0 || line.AtYou {
				t.Errorf("thread line = %d new, at you %v; want 0 and false", line.UnreadCount, line.AtYou)
			}
			if got := fixture.unreadFor(fixture.ada, fixture.dm); got != 0 {
				t.Errorf("unread = %d, want 0", got)
			}
		})
	}
}

// Every ThreadRead carries the reader's half of the thread after the
// read, counted once the marker has crossed the shown run: from the
// Threads tab with a cutoff, from a thread's card, and from a
// conversation read that carries a thread's marker. R1 is kept in the
// thread, R2 also sent to the conversation, R3 kept in the thread.
func TestThreadReadEventsCarryTheLine(t *testing.T) {
	type want struct {
		marker func(r1, r2, r3 string) string
		unread int32
		atYou  bool
	}
	for name, path := range map[string]struct {
		read func(fixture *cardsFixture, rootID, r1 string)
		want want
	}{
		"threads tab with a cutoff": {
			read: func(fixture *cardsFixture, _, r1 string) {
				fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads, UpToItemId: fixture.itemOf(r1)})
			},
			want: want{marker: func(_, r2, _ string) string { return r2 }, unread: 1, atYou: true},
		},
		"thread card": {
			read: func(fixture *cardsFixture, rootID, _ string) {
				fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{"thread:" + rootID}})
			},
			want: want{marker: func(_, _, r3 string) string { return r3 }},
		},
	} {
		t.Run(name, func(t *testing.T) {
			fixture := newCardsFixture(t)
			root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
			r1 := fixture.reply(fixture.bea, root.Id, "kept", false)
			r2 := fixture.reply(fixture.bea, root.Id, "shown", true)
			r3 := fixture.reply(fixture.bea, root.Id, "kept again", false)
			fixture.openTo(fixture.dm, r2.Id)
			sub := fixture.bus.Subscribe("user:" + fixture.adaID)
			defer sub.Close()
			path.read(fixture, root.Id, r1.Id)
			_, threadReads := readEvents(t, sub)
			line := fixture.threadLine(fixture.dm, root.Id)
			if len(threadReads) != 1 {
				t.Fatalf("ThreadRead events = %v, want one", threadReads)
			}
			read := threadReads[0]
			if want := path.want.marker(r1.Id, r2.Id, r3.Id); read.LastReadMessageId != want {
				t.Errorf("marker = %s, want %s", read.LastReadMessageId, want)
			}
			if read.UnreadCount != path.want.unread || read.AtYou != path.want.atYou || read.RootSeq == 0 {
				t.Errorf("event: %d new, at you %v, root seq %d; want %d, %v and the root's seq", read.UnreadCount, read.AtYou, read.RootSeq, path.want.unread, path.want.atYou)
			}
			if line.UnreadCount != read.UnreadCount || line.AtYou != read.AtYou {
				t.Errorf("event says %d new, at you %v; the line says %d and %v", read.UnreadCount, read.AtYou, line.UnreadCount, line.AtYou)
			}
		})
	}

	t.Run("conversation read", func(t *testing.T) {
		fixture := newCardsFixture(t)
		root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
		shown := fixture.reply(fixture.bea, root.Id, "shown", true)
		fixture.reply(fixture.bea, root.Id, "kept", false)
		sub := fixture.bus.Subscribe("user:" + fixture.adaID)
		defer sub.Close()
		fixture.openTo(fixture.dm, shown.Id)
		reads := threadReadsOn(sub)
		if len(reads) != 1 || reads[0].LastReadMessageId != shown.Id {
			t.Fatalf("ThreadRead events = %v, want one at %s", reads, shown.Id)
		}
		if read := reads[0]; read.UnreadCount != 1 || !read.AtYou || read.RootSeq == 0 {
			t.Errorf("event: %d new, at you %v, root seq %d; want 1, true and the root's seq", read.UnreadCount, read.AtYou, read.RootSeq)
		}
	})
}
