package chat

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
)

// readRace is two people who share a space channel and a conversation,
// for driving a read and an alert's write against each other.
type readRace struct {
	pool            *pgxpool.Pool
	svc             *Service
	bus             *events.InProcBus
	ada, bea        context.Context
	spaceID         string
	channelID, dmID string
	adaID, beaID    string
}

func newReadRace(t *testing.T) *readRace {
	t.Helper()
	pool := dbtest.New(t)
	ctx := context.Background()
	bus := events.NewInProcBus()
	svc := New(pool, bus, poolUsers{pool})
	person := func(name string) context.Context {
		return authctx.WithIdentity(ctx, authctx.Identity{UserID: dbtest.NewUser(t, pool, name, "member"), Role: authctx.RoleMember})
	}
	ada, bea := person("ada"), person("bea")
	space, err := svc.CreateSpace(ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	invite, err := svc.CreateInvite(ada, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: space.Msg.Space.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.JoinSpace(bea, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: invite.Msg.Invite.Code})); err != nil {
		t.Fatal(err)
	}
	dm, err := svc.OpenDirectMessage(ada, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{authctx.UserID(bea)}}))
	if err != nil {
		t.Fatal(err)
	}
	return &readRace{
		pool: pool, svc: svc, bus: bus, ada: ada, bea: bea,
		spaceID: space.Msg.Space.Id, channelID: space.Msg.DefaultChannel.Id, dmID: dm.Msg.DirectMessage.Channel.Id,
		adaID: authctx.UserID(ada), beaID: authctx.UserID(bea),
	}
}

// saved is a message of ada's in the table with no activity recorded for
// it: where SendMessage stands between publishing the message and
// recording its activity. With a threadRootID it is a reply kept to that
// thread.
func (race *readRace) saved(t *testing.T, channelID, content string, threadRootID *string) messageRow {
	t.Helper()
	var row messageRow
	err := race.svc.inTx(race.ada, func(qtx *dbgen.Queries) error {
		seq, err := qtx.NextChannelSeq(race.ada, channelID)
		if err != nil {
			return err
		}
		created, err := qtx.CreateMessage(race.ada, dbgen.CreateMessageParams{
			ID: rowid.New(), ChannelID: channelID, AuthorID: race.adaID, Content: content,
			ThreadRootID: threadRootID, InChannel: threadRootID == nil, Seq: seq,
		})
		row = messageRow(created)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return row
}

// unreadFor is how many unread items bea holds about a message.
func (race *readRace) unreadFor(t *testing.T, messageID string) int {
	t.Helper()
	var unread int
	if err := race.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM activity_items WHERE user_id = $1 AND message_id = $2 AND read_at IS NULL`,
		race.beaID, messageID).Scan(&unread); err != nil {
		t.Fatal(err)
	}
	return unread
}

// A message is published before its activity is recorded, and a reader
// with the conversation open marks it read on that event, so the read
// and the item's write run at once. Here the read is first: its
// transaction has moved the marker and read the activity behind it (none
// yet) but not committed when the item is written. The write must wait
// for it and find the marker, or the item is born unread behind a marker
// that has passed it, and nothing reads it again (STOOP-606). The read
// is held open by hand, as MarkChannelRead and MarkThreadRead run it,
// and the write goes through notify: for a kind that adds an item, one
// that coalesces, and a thread's, which only the thread's marker reads.
func TestActivityWrittenDuringAReadIsBornRead(t *testing.T) {
	race := newReadRace(t)
	ctx := context.Background()
	root := race.saved(t, race.channelID, "a thread", nil)
	cases := []struct {
		name      string
		channelID string
		rootID    *string
		about     alert
	}{
		{"mention", race.channelID, nil, alert{kind: activityKindMention, spaceID: &race.spaceID}},
		{"dm", race.dmID, nil, alert{kind: activityKindDM, coalesce: true}},
		{"thread reply", race.channelID, &root.ID, alert{kind: activityKindThreadReply, spaceID: &race.spaceID, coalesce: true}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			message := race.saved(t, tc.channelID, "hi bea", tc.rootID)
			sub := race.bus.Subscribe("user:" + race.beaID)
			defer sub.Close()

			read, err := race.pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer read.Rollback(ctx) //nolint:errcheck // a no-op after the commit below
			readQ := dbgen.New(read)
			if _, err := readQ.ShareChannel(ctx, tc.channelID); err != nil {
				t.Fatal(err)
			}
			if tc.rootID != nil {
				_, err = markThreadRead(race.bea, readQ, race.beaID, tc.channelID, *tc.rootID, message.ID)
			} else {
				err = markChannelRead(race.bea, readQ, race.beaID, tc.channelID, message.ID)
			}
			if err != nil {
				t.Fatal(err)
			}

			about := tc.about
			about.msg = message
			done := make(chan error, 1)
			go func() { done <- race.svc.notify(ctx, []string{race.beaID}, about) }()
			// Long enough for a write that does not wait to have finished.
			waited := false
			select {
			case err := <-done:
				done <- err
			case <-time.After(500 * time.Millisecond):
				waited = true
			}
			if err := read.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if err := <-done; err != nil {
				t.Fatal(err)
			}

			if unread := race.unreadFor(t, message.ID); unread != 0 {
				t.Errorf("bea's marker is at the message and %d item about it is stored unread (the write waited for the read: %v)", unread, waited)
			}
			if item := nextItemCreated(t, sub).Item; item.MessageId != message.ID || item.ReadAt == nil {
				t.Errorf("the item's event = %+v, want it read and about %s", item, message.ID)
			}
		})
	}
}

// The other order: the item's write is first, uncommitted when the read
// arrives. The read must wait for it and then read the item, rather than
// look for activity behind the marker from a snapshot the item is not in.
// The write is held open by hand, with the lock writeActivityItems takes,
// since nothing can stop the real one between its statement and its
// commit. So this guards the read's side only: that MarkChannelRead
// takes the channel row in a mode that lock shuts out. It would still
// pass if writeActivityItems stopped taking the row; the test above is
// the one that fails then.
func TestAReadDuringAnActivityWriteReadsTheItem(t *testing.T) {
	race := newReadRace(t)
	ctx := context.Background()
	message := race.saved(t, race.channelID, "hi bea", nil)

	write, err := race.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer write.Rollback(ctx) //nolint:errcheck // a no-op after the commit below
	writeQ := dbgen.New(write)
	if _, err := writeQ.LockChannelNoKey(ctx, race.channelID); err != nil {
		t.Fatal(err)
	}
	items, err := writeQ.CreateActivityItems(ctx, dbgen.CreateActivityItemsParams{
		Ids: []string{rowid.New()}, UserIds: []string{race.beaID}, Kind: activityKindMention, SpaceID: &race.spaceID,
		ChannelID: race.channelID, MessageID: message.ID, ActorID: race.adaID,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].ReadAt != nil {
		t.Fatalf("wrote %+v, want one unread item", items)
	}

	done := make(chan error, 1)
	go func() {
		_, err := race.svc.MarkChannelRead(race.bea, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: race.channelID, MessageId: message.ID}))
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("the read did not wait for the item's write: %v", err)
	case <-time.After(500 * time.Millisecond):
	}
	if err := write.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if unread := race.unreadFor(t, message.ID); unread != 0 {
		t.Errorf("bea read past the message and %d item about it is still unread", unread)
	}
}
