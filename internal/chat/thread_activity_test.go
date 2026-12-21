package chat_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// A thread reply tells the people in the thread who haven't muted it, as
// a thread_reply item per reply; mentions and quotes in it are items of
// their own kind. Its activity item and search hit name the thread.
func TestThreadActivity(t *testing.T) {
	pool, _, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	casey := newUser(t, pool, "casey", authctx.RoleMember)
	dot := newUser(t, pool, "dot", authctx.RoleMember)
	sp, err := svc.CreateSpace(ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID, channelID := sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	for _, who := range []context.Context{bea, casey, dot} {
		inv, _ := svc.CreateInvite(ada, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: spaceID}))
		if _, err := svc.JoinSpace(who, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
			t.Fatal(err)
		}
	}
	send := func(ctx context.Context, content, threadRoot string) *chatv1.Message {
		t.Helper()
		res, err := svc.SendMessage(ctx, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: content, ThreadRootId: threadRoot}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Message
	}
	items := func(ctx context.Context) []*chatv1.ActivityItem {
		t.Helper()
		res, err := svc.HeldActivity(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	threadItems := func(ctx context.Context) []*chatv1.ActivityItem {
		t.Helper()
		var out []*chatv1.ActivityItem
		for _, item := range items(ctx) {
			if item.Kind == chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY {
				out = append(out, item)
			}
		}
		return out
	}

	root := send(ada, "@channel who has the ladder?", "")
	first := send(bea, "mine", root.Id)
	got := threadItems(ada)
	if len(got) != 1 || got[0].MessageId != first.Id || got[0].ThreadRootId != root.Id {
		t.Fatalf("ada after bea's reply = %+v, want one thread_reply item naming the thread", got)
	}
	if len(threadItems(bea)) != 0 {
		t.Error("bea was told about her own reply")
	}

	// Casey's reply is an item of its own for ada, beside the unread one
	// she has; bea, who replied, gets her first.
	second := send(casey, "I can bring a drill", root.Id)
	if got := threadItems(ada); len(got) != 2 || got[0].MessageId != second.Id || got[1].MessageId != first.Id ||
		got[0].ReadAt != nil || got[1].ReadAt != nil {
		t.Errorf("ada after casey's reply = %+v, want an unread item for each reply, newest first", got)
	}
	if len(threadItems(bea)) != 1 || len(threadItems(casey)) != 0 {
		t.Errorf("after casey's reply: bea %d, casey %d thread items; want 1, 0", len(threadItems(bea)), len(threadItems(casey)))
	}
	if len(items(dot)) != 1 {
		t.Errorf("dot, in only through @channel, has %d items; want just the @channel mention", len(items(dot)))
	}

	// A reply that mentions dot by name is a mention for her, and puts her
	// in the thread: the next reply reaches her as a thread_reply.
	send(casey, mentionOf(dot)+" can you hold it steady?", root.Id)
	if got := items(dot); len(got) != 2 || got[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_MENTION || got[0].ThreadRootId != root.Id {
		t.Errorf("dot after a mention in the thread = %+v, want a mention naming the thread", got)
	}
	send(bea, "saturday then", root.Id)
	if len(threadItems(dot)) != 1 {
		t.Errorf("dot, mentioned by name, has %d thread_reply items; want 1", len(threadItems(dot)))
	}

	// Read or unread, the next reply is one more: ada has an item for
	// each of the four replies so far.
	if _, err := svc.MarkActivityRead(ada, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true})); err != nil {
		t.Fatal(err)
	}
	send(bea, "bring snacks", root.Id)
	if got := threadItems(ada); len(got) != 5 || got[0].ReadAt != nil || got[1].ReadAt == nil {
		t.Errorf("ada after reading and a new reply = %d thread items, want 5 with only the newest unread", len(got))
	}

	// A mute stops the items, a mention in the muted thread included.
	if _, err := svc.SetThreadMuted(ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.MarkActivityRead(ada, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true})); err != nil {
		t.Fatal(err)
	}
	before := len(items(ada))
	send(bea, "and chairs", root.Id)
	if after := len(items(ada)); after != before {
		t.Errorf("ada muted the thread and got %d new items for a reply", after-before)
	}
	send(bea, mentionOf(ada)+" you too", root.Id)
	if after := len(items(ada)); after != before {
		t.Errorf("ada muted the thread and got %d new items for a mention in it", after-before)
	}

	// Someone who replied and then left the space hears nothing more.
	if _, err := svc.KickMember(ada, connect.NewRequest(&chatv1.KickMemberRequest{SpaceId: spaceID, UserId: authctx.UserID(casey)})); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.MarkActivityRead(casey, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true})); err != nil {
		t.Fatal(err)
	}
	before = len(items(casey))
	send(bea, "it is in my shed", root.Id)
	if after := len(items(casey)); after != before {
		t.Errorf("casey, kicked, got %d new items for a later reply; want none", after-before)
	}

	found, err := svc.SearchMessages(bea, connect.NewRequest(&chatv1.SearchMessagesRequest{
		Scope: &chatv1.SearchMessagesRequest_SpaceId{SpaceId: spaceID}, Query: "drill",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if hits := found.Msg.Messages; len(hits) != 1 || hits[0].ThreadRootId != root.Id {
		t.Errorf("search for a thread reply = %+v, want one hit naming the thread", hits)
	}
}

// In a DM, a thread reply is one item for the other person, a
// thread_reply, not one and a DM.
func TestThreadActivityInADM(t *testing.T) {
	pool, _, svc := newTestService(t)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	if _, err := pool.Exec(context.Background(), `UPDATE users SET role = 'admin' WHERE id = $1`, authctx.UserID(ada)); err != nil {
		t.Fatal(err)
	}
	ada = authctx.WithIdentity(context.Background(), authctx.Identity{UserID: authctx.UserID(ada), Role: authctx.RoleAdmin, Credential: authctx.Credential{Kind: authctx.CredentialSession}})
	dm, err := svc.OpenDirectMessage(ada, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{authctx.UserID(bea)}}))
	if err != nil {
		t.Fatal(err)
	}
	channelID := dm.Msg.DirectMessage.Channel.Id
	root, err := svc.SendMessage(ada, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "root"}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SendMessage(bea, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "reply", ThreadRootId: root.Msg.Message.Id})); err != nil {
		t.Fatal(err)
	}
	res, err := svc.HeldActivity(ada)
	if err != nil {
		t.Fatal(err)
	}
	if items := res; len(items) != 1 || items[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY {
		t.Errorf("ada's items = %+v, want one thread_reply item", items)
	}
}

// toldAbout is who holds an item about a message, by username, with its
// kind: "ada:thread_reply bea:mention".
func toldAbout(t *testing.T, pool *pgxpool.Pool, messageID string) string {
	t.Helper()
	var told string
	if err := pool.QueryRow(context.Background(),
		`SELECT COALESCE(string_agg(u.username || ':' || a.kind, ' ' ORDER BY u.username), '')
		 FROM activity_items a JOIN users u ON u.id = a.user_id WHERE a.message_id = $1`, messageID).Scan(&told); err != nil {
		t.Fatal(err)
	}
	return told
}

// In a one-to-one conversation a reply only in a thread tells the other
// person always, even when the thread is the replier's alone so far.
func TestThreadReplyInAPairTellsTheOtherPerson(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "bread?"})
	reply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "and wine", ThreadRootId: root.Id})
	if got := toldAbout(t, fixture.pool, reply.Id); got != "ada:thread_reply" {
		t.Errorf("told about bea's reply under her own message = %q, want ada's thread_reply", got)
	}
	if card := fixture.expect(threads, "thread:"+root.Id)[0]; !card.Unread || !card.AtYou {
		t.Errorf("ada's thread card = %+v, want unread and at you", card)
	}
	// Bea's root is on For you; her reply is red on Threads.
	fixture.alerts(true, true, true)
	// In a pair both are in every thread, so her thread line says what
	// her card says.
	if line := fixture.threadLine(fixture.dm, root.Id); !line.Participating || line.UnreadCount != 1 || !line.AtYou {
		t.Errorf("ada's thread line = %+v, want participating, 1 unread, at you", line)
	}
}

// threadLine is ada's summary of a root, as her page of the channel shows it.
func (fixture *cardsFixture) threadLine(channelID, rootID string) *chatv1.ThreadSummary {
	fixture.t.Helper()
	res, err := fixture.svc.ListMessages(fixture.ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID}))
	if err != nil {
		fixture.t.Fatal(err)
	}
	for _, message := range res.Msg.Messages {
		if message.Id == rootID {
			return message.Thread
		}
	}
	fixture.t.Fatalf("root %s not on the page", rootID)
	return nil
}

// A reply also sent to a one-to-one conversation is a thread_reply for
// the other person, who is in every thread there: the conversation's
// marker leaves it, and the thread's reads it.
func TestReplyAlsoSentInAPair(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	reply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes", ThreadRootId: root.Id, AlsoSendToChannel: true})
	if got := toldAbout(t, fixture.pool, reply.Id); got != "ada:thread_reply" {
		t.Errorf("told about a reply also sent to the pair = %q, want ada's thread_reply", got)
	}
	if _, err := fixture.svc.MarkChannelRead(fixture.ada, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: fixture.dm})); err != nil {
		t.Fatal(err)
	}
	fixture.alerts(false, true, true)
	if _, err := fixture.svc.MarkThreadRead(fixture.ada, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id})); err != nil {
		t.Fatal(err)
	}
	fixture.alerts(false, false, false)
}

// In a person's own notes a reply in a thread tells nobody.
func TestThreadReplyInNotesTellsNobody(t *testing.T) {
	fixture := newCardsFixture(t)
	notes := openDM(t, fixture.svc, fixture.ada).Channel.Id
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: notes, Content: "groceries"})
	reply := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: notes, Content: "bread", ThreadRootId: root.Id})
	if got := toldAbout(t, fixture.pool, reply.Id); got != "" {
		t.Errorf("told about a reply in notes = %q, want nobody", got)
	}
	fixture.alerts(false, false, false)
}

// In a group a reply only in a thread tells the people in the thread and
// whoever it mentions, nobody else; one also sent to the conversation
// tells everyone in it.
func TestThreadReplyInAGroupTellsTheThread(t *testing.T) {
	pool, _, svc := newTestService(t)
	people := map[string]context.Context{}
	for _, name := range []string{"ada", "bea", "casey", "dan", "eve"} {
		people[name] = newUser(t, pool, name, authctx.RoleMember)
	}
	space, err := svc.CreateSpace(people["ada"], connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	joinSpace(t, svc, people["ada"], space.Msg.Space.Id, people["bea"], people["casey"], people["dan"], people["eve"])
	group := openDM(t, svc, people["ada"], authctx.UserID(people["bea"]), authctx.UserID(people["casey"]),
		authctx.UserID(people["dan"]), authctx.UserID(people["eve"])).Channel.Id
	send := func(who string, req *chatv1.SendMessageRequest) *chatv1.Message {
		t.Helper()
		req.ChannelId = group
		res, err := svc.SendMessage(people[who], connect.NewRequest(req))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Message
	}
	root := send("ada", &chatv1.SendMessageRequest{Content: "dinner saturday?"})
	first := send("bea", &chatv1.SendMessageRequest{Content: "yes", ThreadRootId: root.Id})
	if got := toldAbout(t, pool, first.Id); got != "ada:thread_reply" {
		t.Errorf("told about the first reply = %q, want the root's author alone", got)
	}
	named := send("bea", &chatv1.SendMessageRequest{Content: mentionOf(people["casey"]) + " coming?", ThreadRootId: root.Id})
	if got := toldAbout(t, pool, named.Id); got != "ada:thread_reply casey:mention" {
		t.Errorf("told about a reply naming casey = %q, want ada's thread_reply and casey's mention", got)
	}
	everyone := send("bea", &chatv1.SendMessageRequest{Content: "eight o'clock", ThreadRootId: root.Id, AlsoSendToChannel: true})
	if got := toldAbout(t, pool, everyone.Id); got != "ada:thread_reply casey:thread_reply dan:dm eve:dm" {
		t.Errorf("told about a reply also sent to the conversation = %q, want the thread's people and everyone else", got)
	}
}
