package chat_test

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/events"
)

// readActivityFixture is a space of ada, bea and casey, for what moving a
// read marker does to activity.
type readActivityFixture struct {
	t         *testing.T
	pool      *pgxpool.Pool
	bus       *events.InProcBus
	svc       *chat.Service
	spaceID   string
	channelID string
	ada, bea  context.Context
	casey     context.Context
}

func newReadActivityFixture(t *testing.T) *readActivityFixture {
	t.Helper()
	pool, bus, svc := newTestService(t)
	fx := &readActivityFixture{
		t: t, pool: pool, bus: bus, svc: svc,
		ada:   newUser(t, pool, "ada", authctx.RoleMember),
		bea:   newUser(t, pool, "bea", authctx.RoleMember),
		casey: newUser(t, pool, "casey", authctx.RoleMember),
	}
	sp, err := svc.CreateSpace(fx.ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	fx.spaceID, fx.channelID = sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	for _, who := range []context.Context{fx.bea, fx.casey} {
		inv, _ := svc.CreateInvite(fx.ada, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: sp.Msg.Space.Id}))
		if _, err := svc.JoinSpace(who, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
			t.Fatal(err)
		}
	}
	return fx
}

func (fx *readActivityFixture) send(ctx context.Context, req *chatv1.SendMessageRequest) *chatv1.Message {
	fx.t.Helper()
	if req.ChannelId == "" {
		req.ChannelId = fx.channelID
	}
	res, err := fx.svc.SendMessage(ctx, connect.NewRequest(req))
	if err != nil {
		fx.t.Fatal(err)
	}
	return res.Msg.Message
}

// unread is the person's unread items by the message each is about, and
// how many there are.
func (fx *readActivityFixture) unread(ctx context.Context) (map[string]chatv1.ActivityKind, int32) {
	fx.t.Helper()
	res, err := fx.svc.HeldActivity(ctx)
	if err != nil {
		fx.t.Fatal(err)
	}
	out := map[string]chatv1.ActivityKind{}
	for _, item := range res {
		if item.ReadAt == nil {
			out[item.MessageId] = item.Kind
		}
	}
	return out, chat.UnreadActivity(res)
}

func (fx *readActivityFixture) readChannel(ctx context.Context, messageID string) {
	fx.t.Helper()
	fx.readChannelIn(ctx, fx.channelID, messageID)
}

func (fx *readActivityFixture) readChannelIn(ctx context.Context, channelID, messageID string) {
	fx.t.Helper()
	if _, err := fx.svc.MarkChannelRead(ctx, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: channelID, MessageId: messageID})); err != nil {
		fx.t.Fatal(err)
	}
}

func (fx *readActivityFixture) readThread(ctx context.Context, rootID, replyID string) {
	fx.t.Helper()
	if _, err := fx.svc.MarkThreadRead(ctx, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: rootID, ReplyId: replyID})); err != nil {
		fx.t.Fatal(err)
	}
}

// The channel read marker reads the mentions and replies it passes, and
// only the reader's: the rest stay unread until the marker reaches them.
func TestChannelReadClearsActivity(t *testing.T) {
	fx := newReadActivityFixture(t)
	mine := fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "anyone got a ladder?"})
	first := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " " + mentionOf(fx.casey) + " me"})
	reply := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: "here", ReplyToMessageId: mine.Id})
	last := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " saturday?"})
	if got, _ := fx.unread(fx.ada); len(got) != 3 || got[reply.Id] != chatv1.ActivityKind_ACTIVITY_KIND_REPLY {
		t.Fatalf("ada before reading = %v, want two mentions and a reply", got)
	}

	fx.readChannel(fx.ada, reply.Id)
	got, count := fx.unread(fx.ada)
	if len(got) != 1 || count != 1 {
		t.Errorf("ada read up to the reply: unread %v (count %d), want only the later mention", got, count)
	}
	if _, ok := got[last.Id]; !ok {
		t.Errorf("the mention after the marker was read: %v", got)
	}
	if got, _ := fx.unread(fx.casey); len(got) != 1 {
		t.Errorf("casey's mention went with ada's read: unread %v", got)
	} else if _, ok := got[first.Id]; !ok {
		t.Errorf("casey's unread = %v, want her mention", got)
	}

	// An older target leaves the marker where it was, and clears against
	// where it is.
	fx.readChannel(fx.ada, first.Id)
	if got, _ := fx.unread(fx.ada); len(got) != 1 {
		t.Errorf("an older read changed ada's unread to %v", got)
	}
	fx.readChannel(fx.ada, "")
	if got, count := fx.unread(fx.ada); len(got) != 0 || count != 0 {
		t.Errorf("ada read the channel to its end: unread %v (count %d), want none", got, count)
	}
}

// Sending moves the author's marker to their message, and reads what it
// passes, as opening the channel would.
func TestSendingClearsActivity(t *testing.T) {
	fx := newReadActivityFixture(t)
	fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " ladder?"})
	root := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: "drills"})
	inThread := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " yours?", ThreadRootId: root.Id})

	// A reply in the thread reads the thread, not the channel.
	fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "yes", ThreadRootId: root.Id})
	got, _ := fx.unread(fx.ada)
	if _, ok := got[inThread.Id]; ok || len(got) != 1 {
		t.Errorf("ada replied in the thread: unread %v, want only the channel mention", got)
	}
	fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "on my way"})
	if got, _ := fx.unread(fx.ada); len(got) != 0 {
		t.Errorf("ada wrote in the channel: unread %v, want none", got)
	}
}

// The channel's marker leaves a thread's items to the thread's marker,
// except a mention in a reply also sent to the channel, which the
// channel shows. A thread's marker reads its own thread and no other.
func TestThreadReadClearsActivity(t *testing.T) {
	fx := newReadActivityFixture(t)
	rootA := fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "ladder"})
	rootB := fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "drill"})
	replyA := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: rootA.Id})
	mentionA := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " come get it", ThreadRootId: rootA.Id})
	mentionB := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " borrow it", ThreadRootId: rootB.Id})
	alsoSent := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " it's on the porch", ThreadRootId: rootB.Id, AlsoSendToChannel: true})
	// Thread A: a thread_reply item for bea's reply and a mention; thread
	// B: two mentions, the second also in the channel.
	got, _ := fx.unread(fx.ada)
	if len(got) != 4 || got[replyA.Id] != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY {
		t.Fatalf("ada before reading = %v, want a thread_reply item and three mentions", got)
	}

	fx.readChannel(fx.ada, "")
	got, _ = fx.unread(fx.ada)
	if _, ok := got[alsoSent.Id]; ok {
		t.Errorf("the mention also sent to the channel stayed unread after reading the channel")
	}
	if len(got) != 3 {
		t.Errorf("ada read the channel: unread %v, want thread A's two items and thread B's first mention", got)
	}

	fx.readThread(fx.ada, rootA.Id, "")
	got, _ = fx.unread(fx.ada)
	if _, ok := got[mentionA.Id]; ok {
		t.Errorf("ada read thread A and its mention stayed unread")
	}
	if _, ok := got[mentionB.Id]; !ok || len(got) != 1 {
		t.Errorf("ada read thread A: unread %v, want thread B's mention alone", got)
	}

	// A thread_reply item clears at the thread's marker, not before it.
	fx.send(fx.casey, &chatv1.SendMessageRequest{Content: "me too", ThreadRootId: rootA.Id})
	later := fx.send(fx.casey, &chatv1.SendMessageRequest{Content: "and me", ThreadRootId: rootA.Id})
	if got, _ := fx.unread(fx.ada); got[later.Id] != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY {
		t.Fatalf("ada after casey's replies = %v, want a thread_reply item at the newest", got)
	}
	fx.readChannel(fx.ada, "")
	if got, _ := fx.unread(fx.ada); got[later.Id] != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY {
		t.Errorf("reading the channel read thread A's thread_reply item")
	}
	fx.readThread(fx.ada, rootA.Id, "")
	if got, _ := fx.unread(fx.ada); len(got) != 1 {
		t.Errorf("ada read thread A again: unread %v, want thread B's mention alone", got)
	}
}

// readsOnThreadChanged is a bus whose ThreadChanged runs a read before
// SendMessage carries on, as a client answering the event can.
type readsOnThreadChanged struct {
	events.Bus
	read func()
}

func (bus readsOnThreadChanged) Publish(topic string, ev *realtimev1.ServerEvent) {
	bus.Bus.Publish(topic, ev)
	if _, ok := ev.Payload.(*realtimev1.ServerEvent_ThreadChanged); ok {
		bus.read()
	}
}

// A read answering a reply's own events can land before SendMessage
// publishes the reply's items. They were saved with the reply, so the
// read reads them, whatever their kind, and their events, which go out
// after it, leave nothing unread behind.
func TestThreadReadBeforeTheItemIsPublished(t *testing.T) {
	fx := newReadActivityFixture(t)
	root := fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "ladder"})
	bus := events.NewInProcBus()
	racing := chat.New(fx.pool, readsOnThreadChanged{bus, func() {
		fx.readThread(fx.ada, root.Id, "")
	}}, dbDirectory{fx.pool})
	sub := bus.Subscribe("user:" + authctx.UserID(fx.ada))
	defer sub.Close()

	replies := []struct {
		name string
		req  *chatv1.SendMessageRequest
		kind chatv1.ActivityKind
	}{
		{"a thread reply", &chatv1.SendMessageRequest{Content: "mine"}, chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY},
		{"a mention", &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " come get it"}, chatv1.ActivityKind_ACTIVITY_KIND_MENTION},
		{"a mention also sent to the channel", &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " on the porch", AlsoSendToChannel: true}, chatv1.ActivityKind_ACTIVITY_KIND_MENTION},
	}
	for _, reply := range replies {
		t.Run(reply.name, func(t *testing.T) {
			reply.req.ChannelId, reply.req.ThreadRootId = fx.channelID, root.Id
			res, err := racing.SendMessage(fx.bea, connect.NewRequest(reply.req))
			if err != nil {
				t.Fatal(err)
			}
			item := nextActivityItem(t, sub).Item
			if item.MessageId != res.Msg.Message.Id || item.Kind != reply.kind {
				t.Errorf("ada's event after the read landed first = %v, want the reply's item", item)
			}
			if got, count := fx.unread(fx.ada); len(got) != 0 || count != 0 {
				t.Errorf("ada after the read landed first: unread %v (count %d), want none", got, count)
			}
		})
	}
}

// Every unread item the marker passes clears, however many there are
// (more than a page of the Activity sidebar).
func TestChannelReadClearsBeyondFirstPage(t *testing.T) {
	fx := newReadActivityFixture(t)
	const sent = 60
	for range sent {
		fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " ping"})
	}
	if _, count := fx.unread(fx.ada); count != sent {
		t.Fatalf("ada has %d unread, want %d", count, sent)
	}
	fx.readChannel(fx.ada, "")
	if _, count := fx.unread(fx.ada); count != 0 {
		t.Errorf("ada read the channel and has %d unread, want 0", count)
	}
}

// A read in one channel leaves another channel's items alone.
func TestChannelReadStaysInItsChannel(t *testing.T) {
	fx := newReadActivityFixture(t)
	other, err := fx.svc.CreateChannel(fx.ada, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: fx.spaceID, Name: "garden"}))
	if err != nil {
		t.Fatal(err)
	}
	fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " here"})
	there := fx.send(fx.bea, &chatv1.SendMessageRequest{ChannelId: other.Msg.Channel.Id, Content: mentionOf(fx.ada) + " there"})
	fx.readChannel(fx.ada, "")
	if got, _ := fx.unread(fx.ada); len(got) != 1 {
		t.Errorf("ada read the first channel: unread %v, want the other channel's mention", got)
	} else if _, ok := got[there.Id]; !ok {
		t.Errorf("ada's unread = %v, want the other channel's mention", got)
	}
}

// Inside a thread, every kind about a reply goes with the thread's
// marker, and only up to where the marker stands.
func TestThreadMarkerBounds(t *testing.T) {
	fx := newReadActivityFixture(t)
	root := fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "ladder"})
	first := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: root.Id})
	newest := fx.send(fx.casey, &chatv1.SendMessageRequest{Content: "mine too", ThreadRootId: root.Id})
	if got, _ := fx.unread(fx.ada); got[newest.Id] != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY {
		t.Fatalf("ada = %v, want her thread_reply item at casey's reply", got)
	}
	// A marker at bea's reply has not passed casey's.
	fx.readThread(fx.ada, root.Id, first.Id)
	if got, _ := fx.unread(fx.ada); got[newest.Id] != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY {
		t.Errorf("a thread marker behind the newest reply read its thread_reply item")
	}
	fx.readThread(fx.ada, root.Id, "")

	// A quote-reply to ada's own reply is a reply item in the thread.
	mine := fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "bring it saturday", ThreadRootId: root.Id})
	quote := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: "will do", ThreadRootId: root.Id, ReplyToMessageId: mine.Id})
	if got, _ := fx.unread(fx.ada); got[quote.Id] != chatv1.ActivityKind_ACTIVITY_KIND_REPLY {
		t.Fatalf("ada = %v, want a reply item for bea's quote", got)
	}
	fx.readChannel(fx.ada, "")
	if got, _ := fx.unread(fx.ada); len(got) != 1 {
		t.Errorf("reading the channel read a reply item in a thread: unread %v", got)
	}
	fx.readThread(fx.ada, root.Id, "")
	if got, _ := fx.unread(fx.ada); len(got) != 0 {
		t.Errorf("ada read the thread: unread %v, want none", got)
	}
}

// A dm item goes with where its message is: the channel's marker for a
// message in the conversation, the thread's for a reply kept in a thread.
func TestDMReadClearsActivity(t *testing.T) {
	fx := newReadActivityFixture(t)
	opened, err := fx.svc.OpenDirectMessage(fx.bea, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{authctx.UserID(fx.ada)}}))
	if err != nil {
		t.Fatal(err)
	}
	dmID := opened.Msg.DirectMessage.Channel.Id
	first := fx.send(fx.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "hey"})
	newest := fx.send(fx.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "you there?"})
	if got, _ := fx.unread(fx.ada); got[newest.Id] != chatv1.ActivityKind_ACTIVITY_KIND_DM {
		t.Fatalf("ada = %v, want one dm item at bea's newest message", got)
	}
	fx.readChannelIn(fx.ada, dmID, first.Id)
	if got, _ := fx.unread(fx.ada); len(got) != 1 {
		t.Errorf("a marker behind the newest message read the dm item")
	}
	fx.readChannelIn(fx.ada, dmID, "")
	if got, _ := fx.unread(fx.ada); len(got) != 0 {
		t.Errorf("ada read the conversation: unread %v, want none", got)
	}

	// bea answers herself in a thread: ada isn't in it, but in a pair
	// she is told, with a thread_reply about a reply the conversation
	// doesn't show.
	reply := fx.send(fx.bea, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "found it", ThreadRootId: newest.Id})
	if got, _ := fx.unread(fx.ada); got[reply.Id] != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY {
		t.Fatalf("ada = %v, want a thread_reply item at bea's thread reply", got)
	}
	fx.readChannelIn(fx.ada, dmID, "")
	if got, _ := fx.unread(fx.ada); len(got) != 1 {
		t.Errorf("reading the conversation read an item about a reply kept in its thread")
	}
	fx.readThread(fx.ada, newest.Id, "")
	if got, _ := fx.unread(fx.ada); len(got) != 0 {
		t.Errorf("ada read the thread: unread %v, want none", got)
	}
}

// Only the app reads. Whatever a token holds, a personal token or a
// bot's, MarkChannelRead, MarkThreadRead and MarkActivityRead refuse it
// with the reason, and nothing moves: no marker, no item.
func TestReadingRefusesTokens(t *testing.T) {
	fx := newReadActivityFixture(t)
	root := fx.send(fx.ada, &chatv1.SendMessageRequest{Content: "a thread"})
	fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " in it", ThreadRootId: root.Id})
	mention := fx.send(fx.bea, &chatv1.SendMessageRequest{Content: mentionOf(fx.ada) + " ping"})
	id, _ := authctx.From(fx.ada)
	var everything []authctx.Action
	for _, action := range authctx.AllActions() {
		if action.GrantableTo(authctx.CredentialPersonalToken) {
			everything = append(everything, action)
		}
	}
	before := fx.markers(id.UserID, root.Id)
	tokens := map[string]context.Context{}
	for name, credential := range map[string]authctx.Credential{
		"a personal token with every grant": {ID: uuid.NewString(), Kind: authctx.CredentialPersonalToken, Grants: everything},
		"a bot token":                       {ID: uuid.NewString(), Kind: authctx.CredentialBotToken, Spaces: []string{fx.spaceID}},
	} {
		with := id
		with.Credential = credential
		tokens[name] = authctx.WithIdentity(context.Background(), with)
	}
	for name, token := range tokens {
		_, channelErr := fx.svc.MarkChannelRead(token, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fx.channelID}))
		_, threadErr := fx.svc.MarkThreadRead(token, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id}))
		_, activityErr := fx.svc.MarkActivityRead(token, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true}))
		for call, err := range map[string]error{"MarkChannelRead": channelErr, "MarkThreadRead": threadErr, "MarkActivityRead": activityErr} {
			if connect.CodeOf(err) != connect.CodePermissionDenied || !strings.Contains(err.Error(), "marking read needs the app, not a token") {
				t.Errorf("%s through %s: %v, want refused", call, name, err)
			}
		}
	}
	if got, _ := fx.unread(fx.ada); len(got) != 2 {
		t.Errorf("ada's unread after the tokens = %v, want the two mentions", got)
	} else if _, ok := got[mention.Id]; !ok {
		t.Errorf("ada's unread = %v, want bea's mention", got)
	}
	if after := fx.markers(id.UserID, root.Id); after != before {
		t.Errorf("ada's markers %v → %v: a token moved them", before, after)
	}
}

// markers is a person's channel and thread markers in the fixture's
// channel, as text, "" for none.
func (fx *readActivityFixture) markers(userID, rootID string) [2]string {
	fx.t.Helper()
	var out [2]string
	if err := fx.pool.QueryRow(context.Background(),
		`SELECT COALESCE((SELECT last_read_message_id::text FROM channel_reads WHERE user_id = $1 AND channel_id = $2), ''),
		        COALESCE((SELECT last_read_message_id::text FROM thread_reads WHERE user_id = $1 AND root_message_id = $3), '')`,
		userID, fx.channelID, rootID).Scan(&out[0], &out[1]); err != nil {
		fx.t.Fatal(err)
	}
	return out
}
