package chat

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
)

// A message's activity items are saved in the transaction that posts it
// (recordActivity), so a read is wholly before or wholly after them and a
// failed item write leaves nothing posted.

// holdActivityWrites makes every insert of an activity item wait until
// release.
func (f *systemRows) holdActivityWrites() (release func()) {
	f.t.Helper()
	ctx := context.Background()
	if _, err := f.pool.Exec(ctx, `
		CREATE FUNCTION test_hold_activity() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			PERFORM pg_advisory_xact_lock(424243);
			RETURN NEW;
		END $$;
		CREATE TRIGGER test_hold_activity BEFORE INSERT ON activity_items
		FOR EACH ROW EXECUTE FUNCTION test_hold_activity()`); err != nil {
		f.t.Fatal(err)
	}
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		f.t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(424243)`); err != nil {
		f.t.Fatal(err)
	}
	release = func() { _ = tx.Rollback(ctx) } // a second call does nothing
	f.t.Cleanup(release)
	return release
}

// lockWaiters is how many backends of the test's database wait on a lock.
func (f *systemRows) lockWaiters() int {
	f.t.Helper()
	var waiting int
	if err := f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiting); err != nil {
		f.t.Fatal(err)
	}
	return waiting
}

// settled waits until want backends wait on a lock or done has an answer,
// which it leaves there.
func (f *systemRows) settled(want int, done chan error) {
	f.t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for f.lockWaiters() < want && len(done) == 0 {
		if time.Now().After(deadline) {
			f.t.Fatalf("after 10s neither %d lock waiters nor an answer", want)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// readPast moves reader's marker to a new id, past every message there is
// by then, as MarkChannelRead and MarkThreadRead move it: the channel's,
// or the thread's under rootID when that is set. A request can't name the
// held message, which nobody has been sent.
func (f *systemRows) readPast(reader context.Context, channelID, rootID string) error {
	ctx, readerID := context.Background(), authctx.UserID(reader)
	return f.svc.inTx(ctx, func(qtx *dbgen.Queries) error {
		if _, err := qtx.ShareChannel(ctx, channelID); err != nil {
			return err
		}
		if rootID != "" {
			_, err := markThreadRead(reader, qtx, readerID, channelID, rootID, rowid.New())
			return err
		}
		channel, err := qtx.GetChannel(ctx, channelID)
		if err != nil {
			return err
		}
		_, err = markChannelRead(reader, qtx, readerID, channel, rowid.New())
		return err
	})
}

// alertingSends is a message by ada of each kind that tells bea through
// its own timeline: a mention, a direct message and a thread reply.
func (f *systemRows) alertingSends() map[string]*chatv1.SendMessageRequest {
	f.t.Helper()
	conversation := f.conversation(f.ada, f.bea)
	root := f.send(f.bea, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	return map[string]*chatv1.SendMessageRequest{
		activityKindMention:     {ChannelId: f.channel.ID, Content: "hey <@u:" + authctx.UserID(f.bea) + ":bea>"},
		activityKindDM:          {ChannelId: conversation.ID, Content: "hey"},
		activityKindThreadReply: {ChannelId: f.channel.ID, Content: "me", ThreadRootId: root.Id},
	}
}

// unreadItems is how many items of a kind bea holds, unread and in all.
func (f *systemRows) unreadItems(kind string) (unread, all int) {
	f.t.Helper()
	if err := f.pool.QueryRow(context.Background(),
		`SELECT count(*) FILTER (WHERE read_at IS NULL), count(*) FROM activity_items WHERE user_id = $1 AND kind = $2`,
		authctx.UserID(f.bea), kind).Scan(&unread, &all); err != nil {
		f.t.Fatal(err)
	}
	return unread, all
}

// A read that arrives while a send is writing its items waits for the
// send and then reads them: it can't move the marker past the message and
// miss the item.
func TestReadDuringASendReadsItsItems(t *testing.T) {
	for _, kind := range []string{activityKindMention, activityKindDM, activityKindThreadReply} {
		t.Run(kind, func(t *testing.T) {
			fixture := newSystemRows(t)
			req := fixture.alertingSends()[kind]
			release := fixture.holdActivityWrites()

			sent, read := make(chan error, 1), make(chan error, 1)
			go func() {
				_, err := fixture.svc.SendMessage(fixture.ada, connect.NewRequest(req))
				sent <- err
			}()
			fixture.settled(1, sent)
			go func() { read <- fixture.readPast(fixture.bea, req.ChannelId, req.ThreadRootId) }()
			fixture.settled(2, read)
			if len(read) != 0 {
				t.Error("the read did not wait for the send")
			}
			release()
			if err := <-sent; err != nil {
				t.Fatal(err)
			}
			if err := <-read; err != nil {
				t.Fatal(err)
			}
			if unread, all := fixture.unreadItems(kind); unread != 0 || all != 1 {
				t.Errorf("%d unread of %d items behind the marker, want one item, read", unread, all)
			}
		})
	}
}

// A send that arrives during a read waits for it, so its message is past
// the marker and its item unread.
func TestSendDuringAReadIsPastTheMarker(t *testing.T) {
	for _, kind := range []string{activityKindMention, activityKindDM, activityKindThreadReply} {
		t.Run(kind, func(t *testing.T) {
			fixture := newSystemRows(t)
			ctx := context.Background()
			req := fixture.alertingSends()[kind]
			tx, err := fixture.pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(ctx) //nolint:errcheck // a no-op after the commit below
			if _, err := dbgen.New(tx).ShareChannel(ctx, req.ChannelId); err != nil {
				t.Fatal(err)
			}
			sent := make(chan error, 1)
			go func() {
				_, err := fixture.svc.SendMessage(fixture.ada, connect.NewRequest(req))
				sent <- err
			}()
			fixture.settled(1, sent)
			if len(sent) != 0 {
				t.Error("the send did not wait for the read")
			}
			// The marker moves to an id made while the send waits.
			if req.ThreadRootId != "" {
				_, err = markThreadRead(fixture.bea, dbgen.New(tx), authctx.UserID(fixture.bea), req.ChannelId, req.ThreadRootId, rowid.New())
			} else {
				var channel dbgen.Channel
				if channel, err = dbgen.New(tx).GetChannel(ctx, req.ChannelId); err == nil {
					_, err = markChannelRead(fixture.bea, dbgen.New(tx), authctx.UserID(fixture.bea), channel, rowid.New())
				}
			}
			if err != nil {
				t.Fatal(err)
			}
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if err := <-sent; err != nil {
				t.Fatal(err)
			}
			if unread, all := fixture.unreadItems(kind); unread != 1 || all != 1 {
				t.Errorf("%d unread of %d items, want the new message's, unread", unread, all)
			}
		})
	}
}

// The message goes out before the items about it, and the thread's change
// between the two.
func TestItemsArePublishedAfterTheirMessage(t *testing.T) {
	fixture := newSystemRows(t)
	root := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "who has the ladder?"})
	heard := fixture.svc.bus.(*events.InProcBus).Subscribe(events.SpaceTopic(fixture.spaceID),
		events.UserTopic(authctx.UserID(fixture.bea)), events.UserTopic(authctx.UserID(fixture.cat)))
	defer heard.Close()
	fixture.send(fixture.ada, &chatv1.SendMessageRequest{
		Content: "<@u:" + authctx.UserID(fixture.cat) + ":cat> does", ThreadRootId: root.Id,
	})
	var got []string
	for _, event := range everyEvent(heard) {
		if created := event.GetActivityItemCreated(); created != nil {
			got = append(got, created.Item.Kind.String()+" "+map[string]string{
				authctx.UserID(fixture.bea): "bea", authctx.UserID(fixture.cat): "cat",
			}[created.UserId])
			continue
		}
		got = append(got, fmt.Sprintf("%T", event.Payload))
	}
	want := []string{
		"*realtimev1.ServerEvent_MessageCreated", "*realtimev1.ServerEvent_ThreadChanged",
		"ACTIVITY_KIND_MENTION cat", "ACTIVITY_KIND_THREAD_REPLY bea",
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("published %v, want %v", got, want)
	}
}

// Every other path that posts a message with alerts keeps nothing when an
// item fails to write, and tells nobody. A job's run is made again by the
// next one, which posts it.
func TestFailedActivityRollsBackEveryPath(t *testing.T) {
	fixture := newSystemRows(t)
	ctx := context.Background()
	conversation := fixture.conversation(fixture.ada, fixture.bea)
	open := fixture.poll(fixture.ada, &chatv1.CreatePollRequest{ChannelId: conversation.ID, Question: "Friday?", Options: yesNo})
	card := fixture.goingAndNot(&chatv1.CreateEventRequest{Title: "Movie night"})
	fixture.remind(fixture.ada, conversation.ID, "Order the pizza", time.Hour)
	if _, err := fixture.pool.Exec(ctx, `
		CREATE FUNCTION test_refuse_activity() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'refused by the test';
		END $$;
		CREATE TRIGGER test_refuse_activity BEFORE INSERT ON activity_items
		FOR EACH ROW EXECUTE FUNCTION test_refuse_activity()`); err != nil {
		t.Fatal(err)
	}
	heard := fixture.svc.bus.(*events.InProcBus).Subscribe(events.SpaceTopic(fixture.spaceID),
		events.UserTopic(authctx.UserID(fixture.ada)), events.UserTopic(authctx.UserID(fixture.bea)))
	defer heard.Close()
	rows := func() int {
		t.Helper()
		var count int
		if err := fixture.pool.QueryRow(ctx, `SELECT count(*) FROM messages`).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}
	before := rows()

	paths := map[string]func() error{
		"a poll": func() error {
			_, err := fixture.svc.CreatePoll(fixture.ada, connect.NewRequest(&chatv1.CreatePollRequest{
				ChannelId: conversation.ID, Question: "Saturday?", Options: yesNo,
			}))
			return err
		},
		"closing a poll": func() error {
			_, err := fixture.closePoll(fixture.ada, open.Id)
			return err
		},
		"an event's change": func() error {
			req := editOf(card)
			req.Place = atLink("https://example.com/watch")
			_, err := fixture.updateEvent(fixture.cat, req)
			return err
		},
		"an event's cancel": func() error {
			_, err := fixture.cancelEvent(fixture.cat, card.Id)
			return err
		},
		"an event's start": func() error {
			_, err := fixture.svc.DeliverEventStarts(ctx, startOf(card))
			return err
		},
		"a reminder": func() error {
			_, err := fixture.svc.DeliverReminders(ctx, later())
			return err
		},
	}
	for name, post := range paths {
		if err := post(); err == nil {
			t.Errorf("%s: the failed activity write was not reported", name)
		}
		if after := rows(); after != before {
			t.Errorf("%s: %d messages after it failed, want %d", name, after, before)
		}
	}
	if events := everyEvent(heard); len(events) != 0 {
		t.Errorf("published %v, want nothing", events)
	}
	if poll := fixture.load(open.Id).GetEvent().GetPoll(); poll.ClosedAt != nil {
		t.Error("the poll closed with no closing row")
	}
	if event := fixture.load(card.Id).GetEvent().GetScheduledEvent(); event.CancelledAt != nil || event.Revision != 0 {
		t.Errorf("the event = %v, want it as it was", event)
	}

	if _, err := fixture.pool.Exec(ctx, `DROP TRIGGER test_refuse_activity ON activity_items`); err != nil {
		t.Fatal(err)
	}
	if report := fixture.deliver(later()); report != (ReminderReport{Delivered: 1}) {
		t.Errorf("the next reminder run: %s, want it delivered", describe(report))
	}
	if report := fixture.startEvents(startOf(card)); report != (EventStartReport{Delivered: 1}) {
		t.Errorf("the next start run: %s, want it delivered", describeStarts(report))
	}
}
