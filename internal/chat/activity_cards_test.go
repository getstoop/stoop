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
	svc                    *chat.Service
	owner, ada, bea, casey context.Context
	spaceID, channelID, dm string
	adaID, beaID, caseyID  string
}

func newCardsFixture(t *testing.T) *cardsFixture {
	t.Helper()
	pool, _, svc := newTestService(t)
	fixture := &cardsFixture{
		t: t, pool: pool, svc: svc,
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

// expect checks the tab's cards by key, in order, and both counts.
func (fixture *cardsFixture) expect(tab chatv1.ActivityTab, forYouCount, threadsCount int32, keys ...string) []*chatv1.ActivityCard {
	fixture.t.Helper()
	got := fixture.list(tab)
	var gotKeys []string
	for _, card := range got.Cards {
		gotKeys = append(gotKeys, card.Key)
	}
	if strings.Join(gotKeys, " ") != strings.Join(keys, " ") {
		fixture.t.Fatalf("%v cards = %v, want %v", tab, gotKeys, keys)
	}
	if got.ForYouCount != forYouCount || got.ThreadsCount != threadsCount {
		fixture.t.Errorf("%v counts = %d for you, %d threads; want %d, %d", tab, got.ForYouCount, got.ThreadsCount, forYouCount, threadsCount)
	}
	return got.Cards
}

// items checks the unread items counted per tab, which every listing and
// MarkActivityRead say alike, and that threads_unread goes with the
// count of unread Threads cards.
func (fixture *cardsFixture) items(forYouItems, threadsItems int32) {
	fixture.t.Helper()
	for _, tab := range []chatv1.ActivityTab{forYou, threads} {
		got := fixture.list(tab)
		if got.ForYouItems != forYouItems || got.ThreadsItems != threadsItems {
			fixture.t.Errorf("%v counts %d unread items for you, %d in threads; want %d, %d", tab, got.ForYouItems, got.ThreadsItems, forYouItems, threadsItems)
		}
		if got.ThreadsUnread != (got.ThreadsCount > 0) {
			fixture.t.Errorf("%v: threads_unread %v with %d unread Threads cards", tab, got.ThreadsUnread, got.ThreadsCount)
		}
	}
	read := fixture.markRead(&chatv1.MarkActivityReadRequest{})
	if read.ForYouItems != forYouItems || read.ThreadsItems != threadsItems {
		fixture.t.Errorf("MarkActivityRead counts %d unread items for you, %d in threads; want %d, %d", read.ForYouItems, read.ThreadsItems, forYouItems, threadsItems)
	}
	if read.ThreadsUnread != (read.ThreadsCount > 0) {
		fixture.t.Errorf("MarkActivityRead: threads_unread %v with %d unread Threads cards", read.ThreadsUnread, read.ThreadsCount)
	}
}

func (fixture *cardsFixture) markRead(req *chatv1.MarkActivityReadRequest) *chatv1.MarkActivityReadResponse {
	fixture.t.Helper()
	res, err := fixture.svc.MarkActivityRead(fixture.ada, connect.NewRequest(req))
	if err != nil {
		fixture.t.Fatal(err)
	}
	return res.Msg
}

// Direct messages are not part of Activity: a message there makes no
// card and no count, and neither does a mention or a thread reply there.
// Mark all read on a tab leaves them unread.
func TestActivityCardsLeaveOutDirectMessages(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "saturday?"})
	plain := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "hello"})
	named := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: mentionOf(fixture.ada) + " look"})
	reply := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "yes", ThreadRootId: root.Id})
	unreadItems := func() int {
		t.Helper()
		var unread int
		if err := fixture.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM activity_items WHERE user_id = $1 AND read_at IS NULL`, fixture.adaID).Scan(&unread); err != nil {
			t.Fatal(err)
		}
		return unread
	}
	nothing := func(when string) {
		t.Helper()
		for _, tab := range []chatv1.ActivityTab{forYou, threads} {
			if got := fixture.list(tab); len(got.Cards) != 0 || got.ForYouCount != 0 || got.ThreadsCount != 0 {
				t.Errorf("%s: %v lists %d cards and counts %d, %d; want nothing", when, tab, len(got.Cards), got.ForYouCount, got.ThreadsCount)
			}
		}
		if read := fixture.markRead(&chatv1.MarkActivityReadRequest{}); read.UnreadCount != 0 || read.ForYouCount != 0 || read.ThreadsCount != 0 {
			t.Errorf("%s: MarkActivityRead counts %d, %d, %d; want 0", when, read.UnreadCount, read.ForYouCount, read.ThreadsCount)
		}
		fixture.items(0, 0)
	}

	// As sent: the items exist, since push reads them.
	var kinds string
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT string_agg(DISTINCT kind, ',' ORDER BY kind) FROM activity_items WHERE user_id = $1`, fixture.adaID).Scan(&kinds); err != nil {
		t.Fatal(err)
	}
	if kinds != "dm,mention,thread_reply" || unreadItems() != 3 {
		t.Fatalf("ada's items: kinds %q, %d unread; want a direct message, a mention and a thread reply, 3 unread", kinds, unreadItems())
	}
	nothing("as sent")

	// One item per message, read and unread.
	fixture.forget()
	fixture.item("", "dm", plain, true)
	fixture.item("", "dm", plain, false)
	fixture.item("", "mention", named, false)
	fixture.item("", "thread_reply", reply, false)
	nothing("one item per message")

	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads})
	if got := unreadItems(); got != 3 {
		t.Errorf("after Mark all read on both tabs %d of the conversation's items are unread, want all 3", got)
	}
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	if got := unreadItems(); got != 0 {
		t.Errorf("after Mark all read with no tab %d items are unread, want 0", got)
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
	card := fixture.expect(threads, 0, 1, key)[0]
	if card.Kind != chatv1.ActivityCardKind_ACTIVITY_CARD_KIND_THREAD || !card.Unread || !card.AtYou || card.NewCount != 2 ||
		card.ThreadRootId != root.Id || card.RootPreview != "who has the ladder?" ||
		card.SpaceId != fixture.spaceID || card.ChannelId != fixture.channelID ||
		len(card.Items) != 1 || card.Items[0].MessageId != plain.Id || card.Items[0].ThreadRootId != root.Id {
		t.Errorf("the thread's card = %+v, want one unread card with its @, 2 new, on the newest reply", card)
	}
	if card.FirstUnreadMessageId != named.Id {
		t.Errorf("the thread opens at %q, want its first unread reply %s", card.FirstUnreadMessageId, named.Id)
	}
	fixture.expect(forYou, 0, 1)
	// Of its two unread items the mention is the one counted.
	fixture.items(0, 1)

	// With the mention read, the card keeps its unread reply and loses the @.
	if _, err := fixture.pool.Exec(context.Background(),
		`UPDATE activity_items SET read_at = now() WHERE user_id = $1 AND kind = 'mention'`, fixture.adaID); err != nil {
		t.Fatal(err)
	}
	if card := fixture.expect(threads, 0, 1, key)[0]; card.AtYou || card.NewCount != 1 || !card.Unread || card.FirstUnreadMessageId != plain.Id {
		t.Errorf("with the mention read = %+v, want 1 new, no @, opening at the unread reply", card)
	}
	fixture.items(0, 0)
	// All read: the same card, under Earlier.
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	if card := fixture.expect(threads, 0, 0, key)[0]; card.Unread || card.AtYou || card.NewCount != 0 || card.Items[0].MessageId != plain.Id || card.FirstUnreadMessageId != "" {
		t.Errorf("read = %+v, want the same card, read, on the newest reply, with no first unread", card)
	}
	fixture.items(0, 0)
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
	cards := fixture.expect(forYou, 2, 0, beaKey+":unread", caseyKey+":unread")
	// Two cards, four unread items.
	fixture.items(4, 0)
	stack, single := cards[0], cards[1]
	if stack.Kind != chatv1.ActivityCardKind_ACTIVITY_CARD_KIND_MENTIONS || !stack.Unread || stack.NewCount != 3 || stack.ItemCount != 3 ||
		stack.SpaceId != fixture.spaceID || stack.ChannelId != fixture.channelID || len(stack.Items) != 3 ||
		stack.Items[0].MessageId != quote.Id || stack.Items[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_REPLY ||
		stack.Items[1].MessageId != second.Id || stack.Items[2].MessageId != first.Id {
		t.Errorf("bea's stack = %+v, want her two mentions and her reply, newest first", stack)
	}
	if stack.FirstUnreadMessageId != "" {
		t.Errorf("a card of mentions names a first unread message %q; only a thread's does", stack.FirstUnreadMessageId)
	}
	if single.NewCount != 1 || len(single.Items) != 1 || single.Items[0].MessageId != other.Id || single.Items[0].Preview != "@ada from casey" {
		t.Errorf("casey's card = %+v, want her one mention", single)
	}
	fixture.expect(threads, 2, 0)

	// Read, bea's stack is her Earlier card; a new mention from her is a
	// new card above it.
	var ids []string
	for _, item := range stack.Items {
		ids = append(ids, item.Id)
	}
	if read := fixture.markRead(&chatv1.MarkActivityReadRequest{Ids: ids}); read.ForYouCount != 1 || read.ThreadsCount != 0 || read.UnreadCount != 1 {
		t.Errorf("after reading the stack: %d for you, %d threads, %d in all; want 1, 0, 1", read.ForYouCount, read.ThreadsCount, read.UnreadCount)
	}
	fixture.items(1, 0)
	cards = fixture.expect(forYou, 1, 0, caseyKey+":unread", beaKey+":read")
	if earlier := cards[1]; earlier.Unread || earlier.NewCount != 0 || earlier.ItemCount != 3 || len(earlier.Items) != 3 {
		t.Errorf("bea's read stack = %+v, want her three read items", earlier)
	}
	third := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " three"})
	cards = fixture.expect(forYou, 2, 0, beaKey+":unread", caseyKey+":unread", beaKey+":read")
	if fresh := cards[0]; len(fresh.Items) != 1 || fresh.Items[0].MessageId != third.Id || fresh.NewCount != 1 {
		t.Errorf("bea's new card = %+v, want just the new mention", fresh)
	}

	// A read stack keeps its newest 20 items and says how many it stands for.
	for range 20 {
		fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " again"})
	}
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	cards = fixture.expect(forYou, 0, 0, beaKey+":read", caseyKey+":read")
	if earlier := cards[0]; len(earlier.Items) != 20 || earlier.ItemCount != 24 || earlier.Items[0].Preview != "@ada again" {
		t.Errorf("bea's read stack holds %d items and counts %d, want 20 and 24", len(earlier.Items), earlier.ItemCount)
	}
}

// A muted channel, space or thread leaves no card and no count, and so
// does a place the person can no longer read. The items are written
// before the mute, so they exist whatever a send into a muted place does.
func TestActivityCardsLeaveOutMutedPlaces(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " hello"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " mine", ThreadRootId: root.Id})
	mention := "mentions:" + fixture.channelID + ":" + fixture.beaID + ":unread"
	thread := "thread:" + root.Id
	all := func() {
		t.Helper()
		fixture.expect(forYou, 1, 1, mention)
		fixture.expect(threads, 1, 1, thread)
		fixture.items(1, 1)
	}
	muteThread := func(muted bool) {
		t.Helper()
		if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: muted})); err != nil {
			t.Fatal(err)
		}
	}
	muteChannel := func(muted bool) {
		t.Helper()
		if _, err := fixture.svc.SetChannelMuted(fixture.ada, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: fixture.channelID, Muted: muted})); err != nil {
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
	fixture.expect(forYou, 1, 0, mention)
	fixture.expect(threads, 1, 0)
	fixture.items(1, 0)
	muteThread(false)
	all()

	muteChannel(true)
	fixture.expect(forYou, 0, 0)
	fixture.expect(threads, 0, 0)
	if read := fixture.markRead(&chatv1.MarkActivityReadRequest{}); read.UnreadCount != 0 || read.ForYouCount != 0 || read.ThreadsCount != 0 {
		t.Errorf("MarkActivityRead's counts with the channel muted = %d, %d, %d; want 0", read.UnreadCount, read.ForYouCount, read.ThreadsCount)
	}
	muteChannel(false)
	all()

	muteSpace(true)
	fixture.expect(forYou, 0, 0)
	fixture.expect(threads, 0, 0)
	fixture.items(0, 0)
	muteSpace(false)
	all()

	// Out of the space, its channel's cards go.
	if _, err := fixture.svc.KickMember(fixture.owner, connect.NewRequest(&chatv1.KickMemberRequest{SpaceId: fixture.spaceID, UserId: fixture.adaID})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(forYou, 0, 0)
	fixture.expect(threads, 0, 0)
	fixture.items(0, 0)
}

// Earlier holds a tab's newest 50 read cards from the last 7 days; an
// unread card is listed however old and however many there are.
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
	if len(got.Cards) != 50 || got.ThreadsCount != 0 {
		t.Fatalf("Threads lists %d read cards (count %d), want 50 and 0", len(got.Cards), got.ThreadsCount)
	}
	// The first thread's card, the 51st, is cut.
	if got.Cards[0].ThreadRootId != roots[50] || got.Cards[49].ThreadRootId != roots[1] {
		t.Errorf("Threads runs from %s to %s, want the newest 50, newest first", got.Cards[0].ThreadRootId, got.Cards[49].ThreadRootId)
	}

	// Eight days old: a read item is past Earlier, an unread one is listed.
	longAgo := time.Now().Add(-8 * 24 * time.Hour)
	fixture.item(idAt(longAgo), "mention", old, true)
	fixture.item(idAt(longAgo), "mention", older, false)
	cards := fixture.expect(forYou, 1, 0, "mentions:"+fixture.channelID+":"+fixture.caseyID+":unread")
	if len(cards[0].Items) != 1 || cards[0].Items[0].MessageId != older.Id {
		t.Errorf("the old unread mention's card = %+v", cards[0])
	}
}

// Mark all read clears the open tab only, and never a report or a direct
// message.
func TestMarkActivityReadByTab(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " hello"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " mine", ThreadRootId: root.Id})
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: "or mine", ThreadRootId: root.Id})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	// ada moderates the space, and holds a report item: neither tab's.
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
	unreadItems := func() int32 {
		t.Helper()
		res, err := fixture.svc.ListActivity(fixture.ada, connect.NewRequest(&chatv1.ListActivityRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.UnreadCount
	}
	if got := unreadItems(); got != 5 {
		t.Fatalf("ada holds %d unread items, want a mention, a mention and a reply in a thread, a direct message and a report", got)
	}
	mention := "mentions:" + fixture.channelID + ":" + fixture.beaID
	fixture.expect(forYou, 1, 1, mention+":unread")
	// The direct message and the report are no tab's items, and of the
	// thread's two only the mention is counted.
	fixture.items(1, 1)

	if read := fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads}); read.ForYouCount != 1 || read.ThreadsCount != 0 || read.UnreadCount != 1 {
		t.Errorf("Mark all read on Threads = %d for you, %d threads, %d in all; want 1, 0, 1", read.ForYouCount, read.ThreadsCount, read.UnreadCount)
	}
	fixture.expect(forYou, 1, 0, mention+":unread")
	fixture.items(1, 0)
	if cards := fixture.expect(threads, 1, 0, "thread:"+root.Id); cards[0].Unread {
		t.Error("the thread's card is still unread")
	}

	if read := fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou}); read.ForYouCount != 0 || read.ThreadsCount != 0 || read.UnreadCount != 0 {
		t.Errorf("Mark all read on For you = %d for you, %d threads, %d in all; want 0, 0, 0", read.ForYouCount, read.ThreadsCount, read.UnreadCount)
	}
	fixture.expect(forYou, 0, 0, mention+":read")
	fixture.items(0, 0)
	if got := unreadItems(); got != 2 {
		t.Errorf("after both tabs were read ada holds %d unread items, want the report and the direct message", got)
	}
	// With no tab it reads everything, as it always has.
	fixture.markRead(&chatv1.MarkActivityReadRequest{All: true})
	if got := unreadItems(); got != 0 {
		t.Errorf("after Mark all read with no tab ada holds %d unread items, want 0", got)
	}
}

// A mention item says when its message was an @channel or an @here.
func TestActivityCardsSayEntireChannelAndHere(t *testing.T) {
	fixture := newCardsFixture(t)
	fixture.svc.UsePresence(fakePresence{authctx.UserID(fixture.owner), fixture.adaID})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " just you"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "@channel game night"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "@here quick one"})
	cards := fixture.expect(forYou, 1, 0, "mentions:"+fixture.channelID+":"+authctx.UserID(fixture.owner)+":unread")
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

// A tab lists at most 1,000 unread cards, the newest; its count stays
// exact past that, and so does its count of items, which are mentions
// here so that they count. The threads are written straight into the tables.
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
		 SELECT item_id, $6, 'mention', $5, $4, reply_id, $7 FROM thread`,
		rootIDs, replyIDs, itemIDs, fixture.channelID, fixture.spaceID, fixture.adaID, fixture.beaID); err != nil {
		t.Fatal(err)
	}
	// A second unread item on the oldest thread, older still, which the
	// list cuts: the items counted are one more than the cards.
	fixture.item(idAt(time.Now().Add(-time.Hour)), "mention", &chatv1.Message{Id: replyIDs[0], ChannelId: fixture.channelID, Author: &chatv1.MessageAuthor{Id: fixture.beaID}}, false)
	fixture.items(0, cards+1)
	got := fixture.list(threads)
	if len(got.Cards) != 1000 || got.ThreadsCount != cards || got.ForYouCount != 0 {
		t.Fatalf("Threads lists %d cards and counts %d (for you %d), want 1000 listed and %d counted", len(got.Cards), got.ThreadsCount, got.ForYouCount, cards)
	}
	if got.Cards[0].ThreadRootId != rootIDs[cards-1] || got.Cards[999].ThreadRootId != rootIDs[1] {
		t.Errorf("Threads runs from %s to %s, want the newest 1000, newest first", got.Cards[0].ThreadRootId, got.Cards[999].ThreadRootId)
	}
	if read := fixture.markRead(&chatv1.MarkActivityReadRequest{}); read.ThreadsCount != cards || read.UnreadCount != cards {
		t.Errorf("MarkActivityRead counts %d threads, %d in all; want %d", read.ThreadsCount, read.UnreadCount, cards)
	}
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
	card := fixture.expect(threads, 0, 1, "thread:"+root.Id)[0]
	if card.FirstUnreadMessageId != earlier.Id || card.NewCount != 2 {
		t.Errorf("the thread opens at %q with %d new, want the earlier reply %s and 2", card.FirstUnreadMessageId, card.NewCount, earlier.Id)
	}
}

// The Threads count is of what is addressed to you: a plain reply makes
// its thread unread and counts nothing, and a mention inside it counts.
func TestActivityThreadsItemsCountWhatIsAddressedToYou(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	other := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "a second thread"})
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: "here", ThreadRootId: other.Id})
	mine := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "I have one", ThreadRootId: other.Id})
	unread := func(when string, want bool) {
		t.Helper()
		got := fixture.list(threads)
		read := fixture.markRead(&chatv1.MarkActivityReadRequest{})
		if got.ThreadsUnread != want || read.ThreadsUnread != want {
			t.Errorf("%s: threads_unread %v listed, %v from MarkActivityRead; want %v", when, got.ThreadsUnread, read.ThreadsUnread, want)
		}
	}
	unread("before any reply", false)
	fixture.items(0, 0)

	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "mine", ThreadRootId: root.Id})
	fixture.send(fixture.casey, &chatv1.SendMessageRequest{Content: "or mine", ThreadRootId: root.Id})
	if card := fixture.expect(threads, 0, 1, "thread:"+root.Id)[0]; card.NewCount != 2 || card.AtYou {
		t.Errorf("two plain replies = %+v, want 2 new and no @", card)
	}
	unread("with plain replies only", true)
	fixture.items(0, 0)

	// A mention inside it, and a reply to ada's own message in the other
	// thread: one each.
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionOf(fixture.ada) + " yours?", ThreadRootId: root.Id})
	fixture.items(0, 1)
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "bring it", ThreadRootId: other.Id, ReplyToMessageId: mine.Id})
	fixture.expect(threads, 0, 2, "thread:"+other.Id, "thread:"+root.Id)
	fixture.items(0, 2)
	unread("with a mention and a reply", true)

	if read := fixture.markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads}); read.ThreadsItems != 0 || read.ThreadsUnread || read.ThreadsCount != 0 {
		t.Errorf("after Mark all read on Threads: %d items, unread %v, %d cards; want 0, false, 0", read.ThreadsItems, read.ThreadsUnread, read.ThreadsCount)
	}
	unread("after reading", false)
	fixture.items(0, 0)
}
