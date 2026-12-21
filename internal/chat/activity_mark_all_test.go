package chat_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// conversation is ada's conversation as her Messages list shows it.
func (fixture *cardsFixture) conversation(channelID string) *chatv1.Channel {
	fixture.t.Helper()
	list, err := fixture.svc.ListDirectMessages(fixture.ada, connect.NewRequest(&chatv1.ListDirectMessagesRequest{}))
	if err != nil {
		fixture.t.Fatal(err)
	}
	for _, conversation := range list.Msg.DirectMessages {
		if conversation.Channel.Id == channelID {
			return conversation.Channel
		}
	}
	fixture.t.Fatalf("conversation %s not listed", channelID)
	return nil
}

// threadMarker is ada's read marker in a thread, "" with none.
func (fixture *cardsFixture) threadMarker(rootID string) string {
	fixture.t.Helper()
	var marker string
	err := fixture.pool.QueryRow(context.Background(),
		`SELECT last_read_message_id::text FROM thread_reads WHERE user_id = $1 AND root_message_id = $2`, fixture.adaID, rootID).Scan(&marker)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		fixture.t.Fatal(err)
	}
	return marker
}

// itemOf is ada's activity item about a message.
func (fixture *cardsFixture) itemOf(messageID string) string {
	fixture.t.Helper()
	var id string
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT id::text FROM activity_items WHERE user_id = $1 AND message_id = $2`, fixture.adaID, messageID).Scan(&id); err != nil {
		fixture.t.Fatal(err)
	}
	return id
}

// setMarker writes one of ada's markers behind the service's back: insert
// takes ada, then where, then the message.
func (fixture *cardsFixture) setMarker(insert, where, messageID string) {
	fixture.t.Helper()
	if _, err := fixture.pool.Exec(context.Background(), insert, fixture.adaID, where, messageID); err != nil {
		fixture.t.Fatal(err)
	}
}

// asToken is ada through a personal token with the given grants.
func (fixture *cardsFixture) asToken(grants ...authctx.Action) context.Context {
	return authctx.WithIdentity(context.Background(), authctx.Identity{UserID: fixture.adaID, Role: authctx.RoleMember, Kind: authctx.KindPerson,
		Credential: authctx.Credential{ID: uuid.NewString(), Kind: authctx.CredentialPersonalToken, Grants: grants}})
}

// readEvents is what MarkActivityRead told ada's topic: each ChannelRead
// and ThreadRead before its ActivityRead, which ends the list.
func readEvents(t *testing.T, sub *events.Subscription) (channels []*realtimev1.ChannelRead, threads []*realtimev1.ThreadRead) {
	t.Helper()
	for {
		event := nextEvent(t, sub)
		switch {
		case event.GetChannelRead() != nil:
			channels = append(channels, event.GetChannelRead())
		case event.GetThreadRead() != nil:
			threads = append(threads, event.GetThreadRead())
		case event.GetActivityRead() != nil:
			return channels, threads
		}
	}
}

// Marking the direct messages read in Activity reads the conversations
// too: each one Activity lists moves its marker to the newest message of
// its timeline whose item the request read, and the other tabs and
// devices hear of it. A thread there is on Threads: its items stay
// unread and its marker where it was. A muted conversation stays as it
// was, and a channel's marker never moves for its mentions.
func TestMarkActivityReadReadsConversations(t *testing.T) {
	fixture := newCardsFixture(t)
	forYou := chatv1.ActivityTab_ACTIVITY_TAB_FOR_YOU
	directMessages := chatv1.ActivitySection_ACTIVITY_SECTION_DIRECT_MESSAGES
	quiet := openDM(t, fixture.svc, fixture.ada, fixture.caseyID).Channel.Id
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: quiet, Content: "are you there?"})
	if _, err := fixture.svc.SetChannelMuted(fixture.ada, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: quiet, Muted: true})); err != nil {
		t.Fatal(err)
	}
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "dinner?"})
	first := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes"})
	second := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "at eight"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "I'll bring bread", ThreadRootId: root.Id})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " in general"})
	// Read already: the request does not read it, so the marker stops short of it.
	fixture.markRead(&chatv1.MarkActivityReadRequest{Ids: []string{fixture.itemOf(second.Id)}})

	sub := fixture.bus.Subscribe("user:" + fixture.adaID)
	defer sub.Close()
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou, Section: directMessages})
	channels, threads := readEvents(t, sub)
	if len(channels) != 1 || channels[0].ChannelId != fixture.dm || channels[0].LastReadMessageId != first.Id || channels[0].SpaceId != "" {
		t.Errorf("ChannelRead events = %v, want one for the conversation at %s", channels, first.Id)
	}
	if len(threads) != 0 {
		t.Errorf("ThreadRead events = %v, want none", threads)
	}
	if conversation := fixture.conversation(fixture.dm); conversation.LastReadMessageId != first.Id || conversation.UnreadCount != 1 {
		t.Errorf("conversation marker %s, unread %d; want %s and 1 (the message read before)", conversation.LastReadMessageId, conversation.UnreadCount, first.Id)
	}
	if got := fixture.threadMarker(root.Id); got != "" {
		t.Errorf("thread marker = %s, want none", got)
	}
	if card := fixture.expect(chatv1.ActivityTab_ACTIVITY_TAB_THREADS, "thread:"+root.Id)[0]; !card.Unread || card.NewCount != 1 {
		t.Errorf("the thread's card = %+v, want its reply still unread", card)
	}
	// A muted conversation counts nothing, and keeps its marker.
	if conversation := fixture.conversation(quiet); conversation.LastReadMessageId != "" || conversation.UnreadCount != 0 {
		t.Errorf("muted conversation marker %q, unread %d; want none and 0", conversation.LastReadMessageId, conversation.UnreadCount)
	}

	// A message after the request stays unread, beside the thread's reply.
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "see you"})
	if got := fixture.conversation(fixture.dm).UnreadCount; got != 2 {
		t.Errorf("unread after a new message = %d, want 2", got)
	}

	// Everything else in For you: the conversation's new message, which
	// takes the marker past the one read before, and the mention in
	// general, whose channel marker stays where it was. The thread's reply
	// is Threads', and still counts.
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	if got := fixture.conversation(fixture.dm).UnreadCount; got != 1 {
		t.Errorf("unread after For you = %d, want 1 (the thread's reply)", got)
	}
	general, err := fixture.svc.ListChannels(fixture.ada, connect.NewRequest(&chatv1.ListChannelsRequest{SpaceId: fixture.spaceID}))
	if err != nil {
		t.Fatal(err)
	}
	for _, channel := range general.Msg.Channels {
		if channel.Id == fixture.channelID && (channel.LastReadMessageId != "" || channel.AlertCount != 0) {
			t.Errorf("general marker %q, alert_count %d; want no marker and 0", channel.LastReadMessageId, channel.AlertCount)
		}
	}
}

// Only a read that takes in the direct messages moves their markers:
// everything, For you, or its Direct messages section, but not the
// Threads tab, the Mentions and replies section, a card or an id.
func TestMarkActivityReadMovesConversationsOnlyWithThem(t *testing.T) {
	fixture := newCardsFixture(t)
	message := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	for _, req := range []*chatv1.MarkActivityReadRequest{
		{All: true, Tab: chatv1.ActivityTab_ACTIVITY_TAB_THREADS},
		{All: true, Tab: chatv1.ActivityTab_ACTIVITY_TAB_FOR_YOU, Section: chatv1.ActivitySection_ACTIVITY_SECTION_MENTIONS},
	} {
		fixture.markRead(req)
		if got := fixture.conversation(fixture.dm).UnreadCount; got != 1 {
			t.Errorf("unread after %v = %d, want 1", req, got)
		}
	}
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	if conversation := fixture.conversation(fixture.dm); conversation.UnreadCount != 0 || conversation.LastReadMessageId != message.Id {
		t.Errorf("after everything: marker %s, unread %d; want %s and 0", conversation.LastReadMessageId, conversation.UnreadCount, message.Id)
	}
}

// A marker never moves back: one already past what the request read
// stays, and nothing is told.
func TestMarkActivityReadNeverMovesAConversationBack(t *testing.T) {
	fixture := newCardsFixture(t)
	older := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "one"})
	newer := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "two"})
	// A marker past an unread item, written directly: nothing the service
	// does leaves one (moving a marker reads what it passes).
	fixture.setMarker(`INSERT INTO channel_reads (user_id, channel_id, last_read_message_id) VALUES ($1, $2, $3)`, fixture.dm, newer.Id)
	fixture.markRead(&chatv1.MarkActivityReadRequest{Ids: []string{fixture.itemOf(newer.Id)}})
	sub := fixture.bus.Subscribe("user:" + fixture.adaID)
	defer sub.Close()
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: chatv1.ActivityTab_ACTIVITY_TAB_FOR_YOU})
	if channels, threads := readEvents(t, sub); len(channels) != 0 || len(threads) != 0 {
		t.Errorf("events = %v, %v; want none for a marker that did not move", channels, threads)
	}
	if got := fixture.conversation(fixture.dm).LastReadMessageId; got != newer.Id {
		t.Errorf("marker = %s, want %s (not back to %s)", got, newer.Id, older.Id)
	}
}

// Only the app reads: a token is refused MarkActivityRead whatever it
// holds, and so it moves no marker and reads no item.
func TestMarkActivityReadRefusesTokens(t *testing.T) {
	fixture := newCardsFixture(t)
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	token := fixture.asToken(authctx.ActivityRead, authctx.MessagesRead, authctx.DMsRead, authctx.PreferencesManage)
	if _, err := fixture.svc.MarkActivityRead(token, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("a token's Mark all read: %v, want permission denied", err)
	}
	if got := fixture.conversation(fixture.dm).UnreadCount; got != 1 {
		t.Errorf("unread after a token's read = %d, want 1", got)
	}
	if alerts := fixture.markRead(&chatv1.MarkActivityReadRequest{}); !alerts.ForYouAlert {
		t.Error("the token read the item")
	}
}

// Mark all read with no tab reads a conversation's thread items with
// the rest, and moves both markers there: the conversation's to its
// newest message, and the thread's to its newest reply, each told to the
// other devices.
func TestMarkActivityReadMovesBothMarkersOfAConversation(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "plans?"})
	reply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "maybe", ThreadRootId: root.Id})
	message := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	sub := fixture.bus.Subscribe("user:" + fixture.adaID)
	defer sub.Close()
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	channels, threads := readEvents(t, sub)
	if len(channels) != 1 || channels[0].LastReadMessageId != message.Id {
		t.Errorf("ChannelRead events = %v, want one at %s", channels, message.Id)
	}
	if len(threads) != 1 || threads[0].RootMessageId != root.Id || threads[0].LastReadMessageId != reply.Id || threads[0].ChannelId != fixture.dm {
		t.Errorf("ThreadRead events = %v, want one for the thread at %s", threads, reply.Id)
	}
	if got := fixture.threadMarker(root.Id); got != reply.Id {
		t.Errorf("thread marker = %s, want %s", got, reply.Id)
	}
	if conversation := fixture.conversation(fixture.dm); conversation.LastReadMessageId != message.Id || conversation.UnreadCount != 0 {
		t.Errorf("conversation marker %s, unread %d; want %s and 0", conversation.LastReadMessageId, conversation.UnreadCount, message.Id)
	}
	fixture.alerts(false, false, false)
}

// A reply also sent to a conversation from a thread the person muted is
// in its timeline, but moves no marker: the conversation's stops at the
// newest message outside the muted thread.
func TestMarkActivityReadSkipsAMutedThreadInTheTimeline(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "plans?"})
	plain := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "maybe"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "for everyone", ThreadRootId: root.Id, AlsoSendToChannel: true})
	if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	if got := fixture.conversation(fixture.dm).LastReadMessageId; got != plain.Id {
		t.Errorf("conversation marker = %s, want %s (not the muted thread's reply)", got, plain.Id)
	}
	if got := fixture.threadMarker(root.Id); got != "" {
		t.Errorf("muted thread marker = %s, want none", got)
	}
}

// Mark all read on For you moves a conversation's marker, and the marker
// reads what it passed: an item about a reply also sent to the
// conversation sits on the thread's card, but its message is in the
// timeline, so it is read and named in the answer. A reply kept in the
// thread is not passed and stays unread.
func TestMarkActivityReadReadsWhatTheMarkerPassed(t *testing.T) {
	fixture := newCardsFixture(t)
	group := openDM(t, fixture.svc, fixture.bea, fixture.adaID, fixture.caseyID).Channel.Id
	// ada starts the thread, so she is in it: the reply also sent is a
	// thread_reply on its card, which For you leaves.
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: group, Content: "dinner?"})
	alsoSent := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: group, Content: "at eight", ThreadRootId: root.Id, AlsoSendToChannel: true})
	timeline := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: group, Content: "anyone?"})
	other := fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: group, Content: "thoughts?"})
	kept := fixture.send(fixture.casey, &chatv1.SendMessageRequest{ChannelId: group, Content: mentionOf(fixture.ada) + " you?", ThreadRootId: other.Id})
	alsoSentItem, keptItem := fixture.itemOf(alsoSent.Id), fixture.itemOf(kept.Id)
	// The newest timeline item is read already, so the marker stops at
	// the message before it.
	fixture.markRead(&chatv1.MarkActivityReadRequest{Ids: []string{fixture.itemOf(other.Id)}})

	read := fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	if got := fixture.conversation(group).LastReadMessageId; got != timeline.Id {
		t.Errorf("conversation marker = %s, want %s", got, timeline.Id)
	}
	if len(read.ReadIds) != 1 || read.ReadIds[0] != alsoSentItem {
		t.Errorf("read ids = %v, want the also-sent reply's item %s", read.ReadIds, alsoSentItem)
	}
	for _, key := range []string{"thread:" + root.Id, "thread:" + other.Id} {
		for _, card := range fixture.list(chatv1.ActivityTab_ACTIVITY_TAB_THREADS).Cards {
			if card.Key == key && card.Unread != (key == "thread:"+other.Id) {
				t.Errorf("%s unread = %v", key, card.Unread)
			}
		}
	}
	var keptRead bool
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT read_at IS NOT NULL FROM activity_items WHERE id = $1`, keptItem).Scan(&keptRead); err != nil {
		t.Fatal(err)
	}
	if keptRead {
		t.Error("the mention kept in its thread was read")
	}
	if read.ForYouAlert || !read.ThreadsAlert {
		t.Errorf("flags = %+v, want For you clear and the kept mention's thread red", read)
	}
}

// Mark all read holds each conversation it reads until it commits, so a
// message posted there meanwhile waits, comes after, and stays unread.
// The test makes Mark all read wait on one of the items it reads, then
// sends, and lets both go once each is seen waiting on a lock.
func TestMarkActivityReadHoldsTheConversation(t *testing.T) {
	fixture := newCardsFixture(t)
	ctx := context.Background()
	first := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	blocker, err := fixture.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = blocker.Rollback(ctx) }()
	if _, err := blocker.Exec(ctx, `SELECT 1 FROM activity_items WHERE id = $1 FOR UPDATE`, fixture.itemOf(first.Id)); err != nil {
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
	marked := make(chan error, 1)
	go func() {
		_, err := fixture.svc.MarkActivityRead(fixture.ada, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true}))
		marked <- err
	}()
	waiting(1)
	sent := make(chan error, 1)
	go func() {
		_, err := fixture.svc.SendMessage(fixture.bea, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "meanwhile"}))
		sent <- err
	}()
	waiting(2)
	if err := blocker.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-marked; err != nil {
		t.Fatal(err)
	}
	if err := <-sent; err != nil {
		t.Fatal(err)
	}
	if conversation := fixture.conversation(fixture.dm); conversation.LastReadMessageId != first.Id || conversation.UnreadCount != 1 {
		t.Errorf("marker %s, unread %d; want %s and the message sent meanwhile unread", conversation.LastReadMessageId, conversation.UnreadCount, first.Id)
	}
}
