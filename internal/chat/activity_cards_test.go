package chat_test

import (
	"context"
	"encoding/binary"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/events"
)

const (
	forYou  = chatv1.ActivityTab_ACTIVITY_TAB_FOR_YOU
	threads = chatv1.ActivityTab_ACTIVITY_TAB_THREADS
)

// cardsFixture is a space owned by owner with ada, bea and casey in it.
// The tests read ada's Activity.
type cardsFixture struct {
	t                      *testing.T
	pool                   *pgxpool.Pool
	bus                    *events.InProcBus
	svc                    *chat.Service
	owner, ada, bea, casey context.Context
	spaceID, channelID, dm string
	adaID, beaID, caseyID  string
}

func newCardsFixture(t *testing.T) *cardsFixture {
	t.Helper()
	pool, bus, svc := newTestService(t)
	fixture := &cardsFixture{
		t: t, pool: pool, bus: bus, svc: svc,
		owner: newUser(t, pool, "owner", authctx.RoleMember),
		ada:   newUser(t, pool, "ada", authctx.RoleMember),
		bea:   newUser(t, pool, "bea", authctx.RoleMember),
		casey: newUser(t, pool, "casey", authctx.RoleMember),
	}
	fixture.adaID, fixture.beaID, fixture.caseyID = authctx.UserID(fixture.ada), authctx.UserID(fixture.bea), authctx.UserID(fixture.casey)
	space, err := svc.CreateSpace(fixture.owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	fixture.spaceID, fixture.channelID = space.Msg.Space.Id, space.Msg.DefaultChannel.Id
	joinSpace(t, svc, fixture.owner, fixture.spaceID, fixture.ada, fixture.bea, fixture.casey)
	fixture.dm = openDM(t, svc, fixture.ada, fixture.beaID).Channel.Id
	return fixture
}

func (fixture *cardsFixture) send(who context.Context, req *chatv1.SendMessageRequest) *chatv1.Message {
	fixture.t.Helper()
	if req.ChannelId == "" {
		req.ChannelId = fixture.channelID
	}
	res, err := fixture.svc.SendMessage(who, connect.NewRequest(req))
	if err != nil {
		fixture.t.Fatal(err)
	}
	return res.Msg.Message
}

// forget drops ada's activity items, so a test can write the ones it
// means with item: one per message, whatever the send wrote.
func (fixture *cardsFixture) forget() {
	fixture.t.Helper()
	if _, err := fixture.pool.Exec(context.Background(), `DELETE FROM activity_items WHERE user_id = $1`, fixture.adaID); err != nil {
		fixture.t.Fatal(err)
	}
}

// item writes ada an activity item of a kind about a message, from its
// author, under id; "" mints one. It returns the id.
func (fixture *cardsFixture) item(id, kind string, message *chatv1.Message, read bool) string {
	fixture.t.Helper()
	if id == "" {
		id = uuid.Must(uuid.NewV7()).String()
	}
	if _, err := fixture.pool.Exec(context.Background(),
		`INSERT INTO activity_items (id, user_id, kind, space_id, channel_id, message_id, actor_id, read_at)
		 SELECT $1, $2, $3, c.space_id, c.id, $5, $6, CASE WHEN $7 THEN now() END FROM channels c WHERE c.id = $4`,
		id, fixture.adaID, kind, message.ChannelId, message.Id, message.Author.Id, read); err != nil {
		fixture.t.Fatal(err)
	}
	return id
}

// idAt is an activity item id made at a time.
func idAt(at time.Time) string {
	id := uuid.Must(uuid.NewV7())
	var stamp [8]byte
	binary.BigEndian.PutUint64(stamp[:], uint64(at.UnixMilli())<<16)
	copy(id[:6], stamp[:6])
	return id.String()
}

func (fixture *cardsFixture) list(tab chatv1.ActivityTab) *chatv1.ListActivityCardsResponse {
	fixture.t.Helper()
	res, err := fixture.svc.ListActivityCards(fixture.ada, connect.NewRequest(&chatv1.ListActivityCardsRequest{Tab: tab}))
	if err != nil {
		fixture.t.Fatal(err)
	}
	return res.Msg
}

// expect checks the tab's cards by key, in order.
func (fixture *cardsFixture) expect(tab chatv1.ActivityTab, keys ...string) []*chatv1.ActivityCard {
	fixture.t.Helper()
	got := fixture.list(tab)
	var gotKeys []string
	for _, card := range got.Cards {
		gotKeys = append(gotKeys, card.Key)
	}
	if strings.Join(gotKeys, " ") != strings.Join(keys, " ") {
		fixture.t.Fatalf("%v cards = %v, want %v", tab, gotKeys, keys)
	}
	return got.Cards
}

// alerts checks what the badges show, which both tabs' listings and
// MarkActivityRead say alike.
func (fixture *cardsFixture) alerts(forYouAlert, threadsAlert, threadsUnread bool) {
	fixture.t.Helper()
	check := func(from string, gotForYou, gotThreadsAlert, gotThreadsUnread bool) {
		fixture.t.Helper()
		if gotForYou != forYouAlert || gotThreadsAlert != threadsAlert || gotThreadsUnread != threadsUnread {
			fixture.t.Errorf("%s: for_you_alert %v, threads_alert %v, threads_unread %v; want %v, %v, %v",
				from, gotForYou, gotThreadsAlert, gotThreadsUnread, forYouAlert, threadsAlert, threadsUnread)
		}
	}
	for _, tab := range []chatv1.ActivityTab{forYou, threads} {
		got := fixture.list(tab)
		check(tab.String(), got.ForYouAlert, got.ThreadsAlert, got.ThreadsUnread)
	}
	read := fixture.markRead(&chatv1.MarkActivityReadRequest{})
	check("MarkActivityRead", read.ForYouAlert, read.ThreadsAlert, read.ThreadsUnread)
}

func (fixture *cardsFixture) markRead(req *chatv1.MarkActivityReadRequest) *chatv1.MarkActivityReadResponse {
	fixture.t.Helper()
	res, err := fixture.svc.MarkActivityRead(fixture.ada, connect.NewRequest(req))
	if err != nil {
		fixture.t.Fatal(err)
	}
	return res.Msg
}

// messageIDs is the messages a card's items are about, in order.
func messageIDs(card *chatv1.ActivityCard) string {
	var ids []string
	for _, item := range card.Items {
		ids = append(ids, item.MessageId)
	}
	return strings.Join(ids, " ")
}

// idsOf is the same for messages, newest first.
func idsOf(newestFirst ...*chatv1.Message) string {
	var ids []string
	for _, message := range newestFirst {
		ids = append(ids, message.Id)
	}
	return strings.Join(ids, " ")
}

// A direct message is one card under For you, whatever it shows: a
// message, a mention, a thread's reply also sent there. A conversation
// read as it arrives stays that one card, under Earlier.
func TestActivityCardsDirectMessage(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	plain := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "hello"})
	named := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: mentionOf(fixture.ada) + " look"})
	reply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes", ThreadRootId: root.Id, AlsoSendToChannel: true})
	var kinds string
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT string_agg(kind, ',' ORDER BY id) FROM activity_items WHERE user_id = $1`, fixture.adaID).Scan(&kinds); err != nil {
		t.Fatal(err)
	}
	if kinds != "dm,mention,thread_reply" {
		t.Fatalf("ada's item kinds = %q, want a direct message, a mention and a thread reply", kinds)
	}
	key := "dm:" + fixture.dm
	card := fixture.expect(forYou, key)[0]
	if card.Kind != chatv1.ActivityCardKind_ACTIVITY_CARD_KIND_DM || !card.Unread || card.NewCount != 3 || card.ItemCount != 3 ||
		card.SpaceId != "" || card.ChannelId != fixture.dm || card.ThreadRootId != "" || card.AtYou || card.FirstUnreadMessageId != "" ||
		messageIDs(card) != idsOf(reply, named, plain) || card.Items[0].Preview != "yes" || card.Items[0].Actor.GetId() != fixture.beaID ||
		!card.LatestAt.AsTime().Equal(card.Items[0].CreatedAt.AsTime()) {
		t.Errorf("the conversation's card = %+v, want one unread card of its three items, newest first", card)
	}
	fixture.expect(threads)
	fixture.alerts(true, false, false)

	// Seven messages, five read as they arrived: the same card, unread, on
	// its two unread items.
	sent := []*chatv1.Message{plain, named, reply}
	for _, content := range []string{"four", "five", "six", "seven"} {
		sent = append(sent, fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: content}))
	}
	fixture.forget()
	for index, message := range sent {
		fixture.item("", "dm", message, index < 5)
	}
	card = fixture.expect(forYou, key)[0]
	if !card.Unread || card.NewCount != 2 || card.ItemCount != 7 || messageIDs(card) != idsOf(sent[6], sent[5]) {
		t.Errorf("with two unread of seven = %+v, want 2 new of 7, holding the two unread", card)
	}

	// Read, it is the same card under Earlier, holding its newest five.
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	card = fixture.expect(forYou, key)[0]
	if card.Unread || card.NewCount != 0 || card.ItemCount != 7 || messageIDs(card) != idsOf(sent[6], sent[5], sent[4], sent[3], sent[2]) {
		t.Errorf("read = %+v, want the same card, read, holding the newest 5 of 7", card)
	}
	fixture.alerts(false, false, false)
}

// A thread in a direct message is a card of its own under Threads, as one
// in a channel is, and any unread one is an alert, whatever its replies'
// kind: the thread_reply of someone in it, the dm of someone who is not.
// Its card is at_you only for a mention or a reply to them. Read by its key, or by Mark all read on Threads, it leaves
// the conversation's card alone, and the other way around.
func TestActivityCardsThreadInADirectMessage(t *testing.T) {
	fixture := newCardsFixture(t)
	mine := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	theirs := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "lost my keys"})
	reply := func(root *chatv1.Message, content string) *chatv1.Message {
		return fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: content, ThreadRootId: root.Id})
	}
	first, second := reply(mine, "yes"), reply(mine, "at ten")
	found := reply(theirs, "found them")

	conversation, mineKey, theirsKey := "dm:"+fixture.dm, "thread:"+mine.Id, "thread:"+theirs.Id
	cards := fixture.expect(threads, theirsKey, mineKey)
	if card := cards[1]; card.Kind != chatv1.ActivityCardKind_ACTIVITY_CARD_KIND_THREAD || !card.Unread || card.AtYou || card.NewCount != 2 ||
		card.SpaceId != "" || card.ChannelId != fixture.dm || card.ThreadRootId != mine.Id || card.RootPreview != "saturday?" ||
		card.FirstUnreadMessageId != first.Id || messageIDs(card) != idsOf(second, first) {
		t.Errorf("the card of a thread ada is in = %+v, want both replies, with no @", card)
	}
	if card := cards[0]; card.AtYou || card.NewCount != 1 || messageIDs(card) != idsOf(found) || card.Items[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_DM {
		t.Errorf("the card of a thread ada is not in = %+v, want its dm item, with no @", card)
	}
	if card := fixture.expect(forYou, conversation)[0]; card.NewCount != 1 || messageIDs(card) != idsOf(theirs) {
		t.Errorf("the conversation's card = %+v, want its message alone", card)
	}
	fixture.alerts(true, true, true)

	fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{conversation}})
	fixture.alerts(false, true, true)
	fixture.markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{theirsKey}})
	cards = fixture.expect(threads, mineKey, theirsKey)
	if !cards[0].Unread || cards[1].Unread {
		t.Errorf("after reading one card = %+v, want it read and the other new", cards)
	}
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "hello"})
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads})
	fixture.alerts(true, false, false)
	reply(mine, mentionOf(fixture.ada)+" bring the ladder")
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	fixture.alerts(false, true, true)
	if card := fixture.expect(threads, mineKey, theirsKey)[0]; !card.AtYou || card.NewCount != 1 {
		t.Errorf("the card with a reply naming ada = %+v, want 1 new, with its @", card)
	}
}

// A reply that names you in a thread shows on the thread's card as its @,
// and nowhere in For you.
func TestActivityCardsThreadWithAMention(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	named := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " mine", ThreadRootId: root.Id})
	plain := fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: "I can bring a drill", ThreadRootId: root.Id})

	key := "thread:" + root.Id
	card := fixture.expect(threads, key)[0]
	if card.Kind != chatv1.ActivityCardKind_ACTIVITY_CARD_KIND_THREAD || !card.Unread || !card.AtYou || card.NewCount != 2 || card.ItemCount != 2 ||
		card.ThreadRootId != root.Id || card.RootPreview != "who has the ladder?" ||
		card.SpaceId != fixture.spaceID || card.ChannelId != fixture.channelID ||
		messageIDs(card) != idsOf(plain, named) || card.Items[0].ThreadRootId != root.Id {
		t.Errorf("the thread's card = %+v, want one unread card with its @ and both replies, newest first", card)
	}
	if card.FirstUnreadMessageId != named.Id {
		t.Errorf("the thread opens at %q, want its first unread reply %s", card.FirstUnreadMessageId, named.Id)
	}
	fixture.expect(forYou)
	fixture.alerts(false, true, true)

	// With the mention read, the card keeps its unread reply and loses the @.
	if _, err := fixture.pool.Exec(context.Background(),
		`UPDATE activity_items SET read_at = now() WHERE user_id = $1 AND kind = 'mention'`, fixture.adaID); err != nil {
		t.Fatal(err)
	}
	if card := fixture.expect(threads, key)[0]; card.AtYou || card.NewCount != 1 || card.ItemCount != 2 || !card.Unread ||
		card.FirstUnreadMessageId != plain.Id || messageIDs(card) != idsOf(plain) {
		t.Errorf("with the mention read = %+v, want 1 new of 2, no @, holding and opening at the unread reply", card)
	}
	fixture.alerts(false, false, true)
	// All read: the same card, under Earlier.
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	if card := fixture.expect(threads, key)[0]; card.Unread || card.AtYou || card.NewCount != 0 || messageIDs(card) != idsOf(plain, named) || card.FirstUnreadMessageId != "" {
		t.Errorf("read = %+v, want the same card, read, holding both replies, with no first unread", card)
	}
	fixture.alerts(false, false, false)
}

// Mentions and replies from one person in one channel stack; another
// person's are their own card, and read ones stand apart from unread.
func TestActivityCardsMentionStacks(t *testing.T) {
	fixture := newCardsFixture(t)
	mine := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "game night friday"})
	first := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " one"})
	other := fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " from casey"})
	second := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " two"})
	quote := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "I am in", ReplyToMessageId: mine.Id})

	beaKey := "mentions:" + fixture.channelID + ":" + fixture.beaID
	caseyKey := "mentions:" + fixture.channelID + ":" + fixture.caseyID
	cards := fixture.expect(forYou, beaKey+":unread", caseyKey+":unread")
	fixture.alerts(true, false, false)
	stack, single := cards[0], cards[1]
	if stack.Kind != chatv1.ActivityCardKind_ACTIVITY_CARD_KIND_MENTIONS || !stack.Unread || stack.NewCount != 3 || stack.ItemCount != 3 ||
		stack.SpaceId != fixture.spaceID || stack.ChannelId != fixture.channelID ||
		messageIDs(stack) != idsOf(quote, second, first) || stack.Items[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_REPLY {
		t.Errorf("bea's stack = %+v, want her two mentions and her reply, newest first", stack)
	}
	if stack.FirstUnreadMessageId != "" {
		t.Errorf("a card of mentions names a first unread message %q; only a thread's does", stack.FirstUnreadMessageId)
	}
	if single.NewCount != 1 || messageIDs(single) != idsOf(other) || single.Items[0].Preview != "@ada from casey" {
		t.Errorf("casey's card = %+v, want her one mention", single)
	}
	fixture.expect(threads)

	// Read, bea's stack is her Earlier card; a new mention from her is a
	// new card above it.
	var ids []string
	for _, item := range stack.Items {
		ids = append(ids, item.Id)
	}
	fixture.markRead(&chatv1.MarkActivityReadRequest{Ids: ids})
	cards = fixture.expect(forYou, caseyKey+":unread", beaKey+":read")
	if earlier := cards[1]; earlier.Unread || earlier.NewCount != 0 || earlier.ItemCount != 3 || len(earlier.Items) != 3 {
		t.Errorf("bea's read stack = %+v, want her three read items", earlier)
	}
	fixture.alerts(true, false, false)
	third := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " three"})
	cards = fixture.expect(forYou, beaKey+":unread", caseyKey+":unread", beaKey+":read")
	if fresh := cards[0]; messageIDs(fresh) != idsOf(third) || fresh.NewCount != 1 || fresh.ItemCount != 1 {
		t.Errorf("bea's new card = %+v, want just the new mention", fresh)
	}
}

// A card carries its newest five items and says how many it stands for,
// whatever its kind and whether it is read.
func TestActivityCardsCarryFiveItems(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	var mentions, replies, direct []*chatv1.Message
	for range 7 {
		mentions = append(mentions, fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " again"}))
		replies = append(replies, fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "and again", ThreadRootId: root.Id}))
		direct = append(direct, fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"}))
	}
	newestFive := func(sent []*chatv1.Message) string {
		return idsOf(sent[6], sent[5], sent[4], sent[3], sent[2])
	}
	stackKey := "mentions:" + fixture.channelID + ":" + fixture.beaID
	check := func(unread bool) {
		t.Helper()
		state, newCount := ":read", int32(0)
		if unread {
			state, newCount = ":unread", 7
		}
		cards := fixture.expect(forYou, "dm:"+fixture.dm, stackKey+state)
		cards = append(cards, fixture.expect(threads, "thread:"+root.Id)...)
		for index, sent := range [][]*chatv1.Message{direct, mentions, replies} {
			if card := cards[index]; card.Unread != unread || card.NewCount != newCount || card.ItemCount != 7 || messageIDs(card) != newestFive(sent) {
				t.Errorf("%s (unread %v): %d new of %d, items %s; want %d of 7 and the newest five", card.Key, card.Unread, card.NewCount, card.ItemCount, messageIDs(card), newCount)
			}
		}
		if first := cards[2].FirstUnreadMessageId; unread && first != replies[0].Id {
			t.Errorf("the thread opens at %q, want its first unread reply %s, which the card no longer holds", first, replies[0].Id)
		}
	}
	check(true)
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	check(false)
}

// A muted channel, space or thread leaves no card and no badge, a muted
// conversation too, and so does a place the person can no longer read.
// The items are written before the mute.
func TestActivityCardsLeaveOutMutedPlaces(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " hello"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " mine", ThreadRootId: root.Id})
	mention := "mentions:" + fixture.channelID + ":" + fixture.beaID + ":unread"
	thread, conversation := "thread:"+root.Id, "dm:"+fixture.dm
	all := func() {
		t.Helper()
		fixture.expect(forYou, mention)
		fixture.expect(threads, thread)
		fixture.alerts(true, true, true)
	}
	muteThread := func(muted bool) {
		t.Helper()
		if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: muted})); err != nil {
			t.Fatal(err)
		}
	}
	muteChannel := func(channelID string, muted bool) {
		t.Helper()
		if _, err := fixture.svc.SetChannelMuted(fixture.ada, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: channelID, Muted: muted})); err != nil {
			t.Fatal(err)
		}
	}
	muteSpace := func(muted bool) {
		t.Helper()
		if _, err := fixture.svc.SetSpaceMuted(fixture.ada, connect.NewRequest(&chatv1.SetSpaceMutedRequest{SpaceId: fixture.spaceID, Muted: muted})); err != nil {
			t.Fatal(err)
		}
	}
	all()

	muteThread(true)
	fixture.expect(forYou, mention)
	fixture.expect(threads)
	fixture.alerts(true, false, false)
	muteThread(false)
	all()

	muteChannel(fixture.channelID, true)
	fixture.expect(forYou)
	fixture.expect(threads)
	fixture.alerts(false, false, false)
	muteChannel(fixture.channelID, false)
	all()

	muteSpace(true)
	fixture.expect(forYou)
	fixture.expect(threads)
	fixture.alerts(false, false, false)

	// A conversation, with the space still muted: its card is the badge.
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	fixture.expect(forYou, conversation)
	fixture.alerts(true, false, false)
	muteChannel(fixture.dm, true)
	fixture.expect(forYou)
	fixture.alerts(false, false, false)
	muteChannel(fixture.dm, false)
	muteSpace(false)
	fixture.expect(forYou, conversation, mention)

	// Out of the space, its channel's cards go; the conversation stays.
	if _, err := fixture.svc.KickMember(fixture.owner, connect.NewRequest(&chatv1.KickMemberRequest{SpaceId: fixture.spaceID, UserId: fixture.adaID})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(forYou, conversation)
	fixture.expect(threads)
	fixture.alerts(true, false, false)
}

// Earlier holds a tab's newest 50 read cards from the last 7 days; an
// unread card is listed however old.
func TestActivityCardsEarlierIsCut(t *testing.T) {
	fixture := newCardsFixture(t)
	var roots []string
	var replies []*chatv1.Message
	for range 51 {
		root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "a thread"})
		roots = append(roots, root.Id)
		replies = append(replies, fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "a reply", ThreadRootId: root.Id}))
	}
	old := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " long ago"})
	older := fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " longer ago"})
	fixture.forget()
	for _, reply := range replies {
		fixture.item("", "thread_reply", reply, true)
	}
	got := fixture.list(threads)
	if len(got.Cards) != 50 || got.ThreadsUnread {
		t.Fatalf("Threads lists %d read cards (unread %v), want 50 and nothing unread", len(got.Cards), got.ThreadsUnread)
	}
	// The first thread's card, the 51st, is cut.
	if got.Cards[0].ThreadRootId != roots[50] || got.Cards[49].ThreadRootId != roots[1] {
		t.Errorf("Threads runs from %s to %s, want the newest 50, newest first", got.Cards[0].ThreadRootId, got.Cards[49].ThreadRootId)
	}

	// Eight days old: a read item is past Earlier, an unread one is listed.
	longAgo := time.Now().Add(-8 * 24 * time.Hour)
	fixture.item(idAt(longAgo), "mention", old, true)
	fixture.item(idAt(longAgo), "mention", older, false)
	cards := fixture.expect(forYou, "mentions:"+fixture.channelID+":"+fixture.caseyID+":unread")
	if messageIDs(cards[0]) != idsOf(older) {
		t.Errorf("the old unread mention's card = %+v", cards[0])
	}
}

// Mark all read clears the open tab, or one section of For you, and
// never a report. With no tab it reads everything.
func TestMarkActivityReadByTabAndSection(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " hello"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " mine", ThreadRootId: root.Id})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	// ada moderates the space, and holds a report item: no tab's.
	if _, err := fixture.pool.Exec(context.Background(),
		`UPDATE space_members SET role = 'admin' WHERE space_id = $1 AND user_id = $2`, fixture.spaceID, fixture.adaID); err != nil {
		t.Fatal(err)
	}
	spam := fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: "buy now"})
	if _, err := fixture.svc.ReportMessage(fixture.bea, connect.NewRequest(&chatv1.ReportMessageRequest{
		MessageId: spam.Id, Reason: chatv1.ReportReason_REPORT_REASON_SPAM,
	})); err != nil {
		t.Fatal(err)
	}
	conversation, thread := "dm:"+fixture.dm, "thread:"+root.Id
	unreadItems := func() int32 {
		t.Helper()
		res, err := fixture.svc.HeldActivity(fixture.ada)
		if err != nil {
			t.Fatal(err)
		}
		return chat.UnreadActivity(res)
	}
	if got := unreadItems(); got != 4 {
		t.Fatalf("ada holds %d unread items, want a mention, a mention in a thread, a direct message and a report", got)
	}
	mention := "mentions:" + fixture.channelID + ":" + fixture.beaID
	unread := func(tab chatv1.ActivityTab, keys ...string) {
		t.Helper()
		var got []string
		for _, card := range fixture.list(tab).Cards {
			if card.Unread {
				got = append(got, card.Key)
			}
		}
		if strings.Join(got, " ") != strings.Join(keys, " ") {
			t.Errorf("%v unread cards = %v, want %v", tab, got, keys)
		}
	}
	unread(forYou, conversation, mention+":unread")
	unread(threads, thread)
	fixture.alerts(true, true, true)

	// One section of For you at a time.
	read := fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou, Section: chatv1.ActivitySection_ACTIVITY_SECTION_DIRECT_MESSAGES})
	if !read.ForYouAlert || !read.ThreadsAlert || !read.ThreadsUnread || unreadItems() != 3 {
		t.Errorf("after reading Direct messages: %+v, want every flag still set and 3 items unread", read)
	}
	unread(forYou, mention+":unread")
	unread(threads, thread)
	read = fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou, Section: chatv1.ActivitySection_ACTIVITY_SECTION_MENTIONS})
	if read.ForYouAlert || !read.ThreadsAlert || !read.ThreadsUnread || unreadItems() != 2 {
		t.Errorf("after reading Mentions and replies: %+v, want only the threads' flags and 2 items unread", read)
	}
	unread(forYou)
	unread(threads, thread)

	// The whole of For you, with something new in both sections.
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " again"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst again"})
	unread(forYou, conversation, mention+":unread")
	// A section means nothing on Threads: the tab is read whole.
	read = fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads, Section: chatv1.ActivitySection_ACTIVITY_SECTION_DIRECT_MESSAGES})
	if !read.ForYouAlert || read.ThreadsAlert || read.ThreadsUnread {
		t.Errorf("after Mark all read on Threads: %+v, want only for_you_alert", read)
	}
	unread(forYou, conversation, mention+":unread")
	unread(threads)
	read = fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	if read.ForYouAlert || read.ThreadsAlert || read.ThreadsUnread || unreadItems() != 1 {
		t.Errorf("after Mark all read on For you: %+v, want no flag and the report alone unread", read)
	}
	unread(forYou)
	fixture.alerts(false, false, false)

	// With no tab it reads everything, as it always has.
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	if got := unreadItems(); got != 0 {
		t.Errorf("after Mark all read with no tab %d items are unread, want 0", got)
	}
}

// The Threads badge tells what is addressed to you from the rest: a
// plain reply makes its thread unread, and a mention or a reply to your
// own message inside one raises the alert.
func TestActivityAlertsInThreads(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	other := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "a second thread"})
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: "here", ThreadRootId: other.Id})
	mine := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "I have one", ThreadRootId: other.Id})
	fixture.alerts(false, false, false)

	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: root.Id})
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: "or mine", ThreadRootId: root.Id})
	if card := fixture.expect(threads, "thread:"+root.Id)[0]; card.NewCount != 2 || card.AtYou {
		t.Errorf("two plain replies = %+v, want 2 new and no @", card)
	}
	fixture.alerts(false, false, true)

	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " yours?", ThreadRootId: root.Id})
	fixture.alerts(false, true, true)
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads})
	fixture.alerts(false, false, false)

	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "bring it", ThreadRootId: other.Id, ReplyToMessageId: mine.Id})
	if card := fixture.expect(threads, "thread:"+other.Id, "thread:"+root.Id)[0]; !card.AtYou {
		t.Errorf("a reply to ada's own message in a thread = %+v, want its @", card)
	}
	fixture.alerts(false, true, true)
}

// A mention item says when its message was an @channel or an @here.
func TestActivityCardsSayEntireChannelAndHere(t *testing.T) {
	fixture := newCardsFixture(t)
	fixture.svc.UsePresence(fakePresence{authctx.UserID(fixture.owner), fixture.adaID})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " just you"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "@channel game night"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "@here quick one"})
	cards := fixture.expect(forYou, "mentions:"+fixture.channelID+":"+authctx.UserID(fixture.owner)+":unread")
	items := cards[0].Items
	if len(items) != 3 {
		t.Fatalf("the owner's stack holds %d items, want 3", len(items))
	}
	for index, want := range []struct{ entireChannel, here bool }{{false, true}, {true, false}, {false, false}} {
		if items[index].MentionsEntireChannel != want.entireChannel || items[index].MentionsHere != want.here {
			t.Errorf("%q: @channel %v, @here %v; want %v, %v", items[index].Preview,
				items[index].MentionsEntireChannel, items[index].MentionsHere, want.entireChannel, want.here)
		}
	}
}

// A tab lists at most 1,000 unread cards, the newest; the badges still
// speak for the ones past that. The threads are written straight into
// the tables, and only the oldest, which the list cuts, holds a mention.
func TestActivityCardsUnreadCeiling(t *testing.T) {
	fixture := newCardsFixture(t)
	const cards = 1001
	rootIDs, replyIDs, itemIDs := make([]string, cards), make([]string, cards), make([]string, cards)
	for _, ids := range [][]string{rootIDs, replyIDs, itemIDs} {
		for index := range ids {
			ids[index] = uuid.Must(uuid.NewV7()).String()
		}
	}
	if _, err := fixture.pool.Exec(context.Background(),
		`WITH thread AS (
		     SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::uuid[]) WITH ORDINALITY AS t(root_id, reply_id, item_id, position)
		 ), roots AS (
		     INSERT INTO messages (id, channel_id, author_id, content, seq)
		     SELECT root_id, $4, $6, 'a thread', 1000000 + position FROM thread
		 ), replies AS (
		     INSERT INTO messages (id, channel_id, author_id, content, seq, thread_root_id, in_channel)
		     SELECT reply_id, $4, $7, 'a reply', 2000000 + position, root_id, false FROM thread
		 )
		 INSERT INTO activity_items (id, user_id, kind, space_id, channel_id, message_id, actor_id)
		 SELECT item_id, $6, CASE WHEN position = 1 THEN 'mention' ELSE 'thread_reply' END, $5, $4, reply_id, $7 FROM thread`,
		rootIDs, replyIDs, itemIDs, fixture.channelID, fixture.spaceID, fixture.adaID, fixture.beaID); err != nil {
		t.Fatal(err)
	}
	got := fixture.list(threads)
	if len(got.Cards) != 1000 {
		t.Fatalf("Threads lists %d cards, want 1000", len(got.Cards))
	}
	if got.Cards[0].ThreadRootId != rootIDs[cards-1] || got.Cards[999].ThreadRootId != rootIDs[1] {
		t.Errorf("Threads runs from %s to %s, want the newest 1000, newest first", got.Cards[0].ThreadRootId, got.Cards[999].ThreadRootId)
	}
	for _, card := range got.Cards {
		if card.AtYou {
			t.Fatalf("a listed card has an @: %s", card.Key)
		}
	}
	// The mention is on the card that was cut.
	fixture.alerts(false, true, true)
}

// A thread opens at its oldest unread reply, whichever reply's item was
// written first: two replies sent at once can record theirs out of order.
func TestActivityCardsFirstUnreadGoesByTheMessage(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	earlier := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: root.Id})
	later := fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: "or mine", ThreadRootId: root.Id})
	fixture.forget()
	laterItem := fixture.item("", "thread_reply", later, false)
	earlierItem := fixture.item("", "thread_reply", earlier, false)
	if earlierItem <= laterItem {
		t.Fatalf("the earlier reply's item %s is not after the later reply's %s", earlierItem, laterItem)
	}
	card := fixture.expect(threads, "thread:"+root.Id)[0]
	if card.FirstUnreadMessageId != earlier.Id || card.NewCount != 2 {
		t.Errorf("the thread opens at %q with %d new, want the earlier reply %s and 2", card.FirstUnreadMessageId, card.NewCount, earlier.Id)
	}
}
