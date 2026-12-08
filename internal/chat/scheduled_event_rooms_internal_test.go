package chat

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/db"
	"github.com/getstoop/stoop/internal/dbgen"
)

// Deleting a voice room that events name
// (docs/architecture/messaging.md → Events).

func (f *systemRows) deleteChannel(channelID string) error {
	_, err := f.svc.DeleteChannel(f.ada, connect.NewRequest(&chatv1.DeleteChannelRequest{ChannelId: channelID}))
	return err
}

// The events that named a deleted room stay, with no place: each card
// takes its own channel's next seq and goes out as message_updated, and
// nothing else about the event changes. An event elsewhere is untouched.
func TestDeletingAVoiceRoomClearsItsEvents(t *testing.T) {
	fixture := newSystemRows(t)
	room := fixture.voiceRoom("lounge", false)
	other := fixture.textChannel("films")
	upcoming := fixture.goingAndNot(&chatv1.CreateEventRequest{Title: "Movie night", Place: inRoom(room)})
	over := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Last week", Place: inRoom(room)})
	fixture.setEvent(over.Id, "starts_at = $2", time.Now().Add(-3*time.Hour))
	elsewhere := fixture.event(fixture.bea, &chatv1.CreateEventRequest{ChannelId: other, Title: "Matinee", Place: inRoom(room)})
	untouched := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Picnic"})
	space := fixture.subscribeSpace()
	seqs := map[string]int64{fixture.channel.ID: fixture.channelRow(fixture.channel.ID).Seq, other: fixture.channelRow(other).Seq}

	if err := fixture.deleteChannel(room); err != nil {
		t.Fatal(err)
	}
	want := map[string]int64{upcoming.Id: seqs[fixture.channel.ID] + 1, over.Id: seqs[fixture.channel.ID] + 2, elsewhere.Id: seqs[other] + 1}
	for id, seq := range want {
		card := fixture.load(id)
		if event := card.GetEvent().GetScheduledEvent(); event.Place != nil || event.Revision != 0 || card.Seq != seq {
			t.Errorf("card %s = %v at seq %d, want no place, revision 0, seq %d", id, event, card.Seq, seq)
		}
	}
	if got := answers(fixture.load(upcoming.Id)); got != "going:cat,ada cant:bea" {
		t.Errorf("answers after the room went = %q, want them kept", got)
	}
	if card := fixture.load(untouched.Id); card.GetEvent().GetScheduledEvent().GetPlace().GetAddress() == "" || card.Seq != untouched.Seq {
		t.Errorf("an event at an address changed: %v", card)
	}
	if after := fixture.channelRow(fixture.channel.ID).Seq; after != seqs[fixture.channel.ID]+2 {
		t.Errorf("the channel's seq = %d, want two more than %d", after, seqs[fixture.channel.ID])
	}
	heard := map[string]int64{}
	for _, row := range heardRows(space) {
		if row.kind == "message_updated" {
			heard[row.id] = row.seq
			if row.message.GetEvent().GetScheduledEvent().GetPlace() != nil {
				t.Errorf("card %s was published still naming a place", row.id)
			}
		} else if row.kind != "other" {
			t.Errorf("published a %s for %s, want only the cards and the channel going", row.kind, row.id)
		}
	}
	if fmt.Sprint(heard) != fmt.Sprint(want) {
		t.Errorf("published cards at %v, want %v", heard, want)
	}

	// An event with no place left keeps none through an edit, and can
	// be given one.
	req := editOf(fixture.load(upcoming.Id))
	req.Title = "Film night"
	edited, err := fixture.updateEvent(fixture.cat, req)
	if err != nil {
		t.Fatalf("retitling an event whose room is gone: %v", err)
	}
	if event := edited.GetEvent().GetScheduledEvent(); event.Place != nil || event.Title != "Film night" {
		t.Errorf("the edited card = %v, want the new title and still no place", event)
	}
	if lines := fixture.changeLines(upcoming.Id); len(lines) != 0 {
		t.Errorf("%d change lines after a retitle, want none", len(lines))
	}
	req.Place = atAddress("12 Porch Lane")
	if _, err := fixture.updateEvent(fixture.cat, req); err != nil {
		t.Fatalf("giving it a place again: %v", err)
	}
	if lines := fixture.changeLines(upcoming.Id); len(lines) != 1 || !lines[0].GetEvent().GetEventChanged().PlaceChanged {
		t.Errorf("the lines after a new place = %v, want one place change", lines)
	}
}

// An event that came to name the room in a channel the delete did not
// lock starts the delete over while it may, and is otherwise left to the
// foreign key.
func TestRoomDeleteMeetsAnEventItDidNotLock(t *testing.T) {
	fixture := newSystemRows(t)
	room := fixture.channelRow(fixture.voiceRoom("lounge", false))
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Place: inRoom(room.ID)})
	lock := func(retry bool) ([]clearedCard, error) {
		var cards []clearedCard
		err := fixture.svc.inTx(context.Background(), func(qtx *dbgen.Queries) error {
			var err error
			if cards, err = lockChannelForDelete(context.Background(), qtx, room, nil, retry); err != nil {
				return err
			}
			return qtx.DeleteChannel(context.Background(), room.ID)
		})
		return cards, err
	}
	if _, err := lock(true); !errors.Is(err, errRoomEventsMoved) {
		t.Fatalf("with a retry left: err = %v, want the delete to start over", err)
	}
	if fixture.load(card.Id).GetEvent().GetScheduledEvent().GetPlace().GetVoiceChannelId() != room.ID {
		t.Fatal("the event lost its room to a delete that rolled back")
	}
	cards, err := lock(false)
	if err != nil || len(cards) != 0 {
		t.Fatalf("with no retry left: %d cards stamped, err = %v; want none and the delete to go on", len(cards), err)
	}
	if fixture.load(card.Id).GetEvent().GetScheduledEvent().Place != nil {
		t.Error("the foreign key did not clear the room")
	}
}

// deadlockDetected is Postgres failing one of two transactions that
// wait on each other.
const deadlockDetected = "40P01"

// waitForLockWaiters waits until count backends of the test's database
// wait on a lock: the calls a test started have reached the row it holds.
func (f *systemRows) waitForLockWaiters(count int) {
	f.t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		var waiting int
		if err := f.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiting); err != nil {
			f.t.Fatal(err)
		}
		if waiting == count {
			return
		}
		if time.Now().After(deadline) {
			f.t.Fatalf("%d backends wait on a lock, want %d", waiting, count)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// holdChannel holds a channel's row in a transaction of the test's own.
func (f *systemRows) holdChannel(channelID string) pgx.Tx {
	f.t.Helper()
	held, err := f.pool.Begin(context.Background())
	if err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { _ = held.Rollback(context.Background()) })
	if _, err := held.Exec(context.Background(), `SELECT id FROM channels WHERE id = $1 FOR UPDATE`, channelID); err != nil {
		f.t.Fatal(err)
	}
	return held
}

// A write that names a room and a delete of that room take the channel
// rows in id order, so neither holds one row while it waits on another
// the other holds. Each case holds the lower row, lets the call run into
// it, and then takes the higher row itself: that succeeds at once only
// if the waiting call has not taken it.
func TestEventWritesAndRoomDeletesLockInIDOrder(t *testing.T) {
	fixture := newSystemRows(t)
	// Ids are in creation order: first < room < second.
	first := fixture.channel
	room := fixture.voiceRoom("lounge", false)
	second := fixture.textChannel("films")
	if first.ID >= room || room >= second {
		t.Fatalf("ids out of creation order: %s, %s, %s", first.ID, room, second)
	}
	inFirst := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Place: inRoom(room)})
	inSecond := fixture.event(fixture.cat, &chatv1.CreateEventRequest{ChannelId: second})

	cases := []struct {
		name          string
		lower, higher string
		call          func() error
	}{
		{"creating an event in a channel above its room", room, second, func() error {
			_, err := fixture.createEvent(fixture.cat, &chatv1.CreateEventRequest{ChannelId: second, Place: inRoom(room)})
			return err
		}},
		{"moving an event to a room below its channel", room, second, func() error {
			req := editOf(fixture.load(inSecond.Id))
			req.Place = inRoom(room)
			_, err := fixture.updateEvent(fixture.cat, req)
			return err
		}},
		{"deleting a room above a channel whose events name it", first.ID, room, func() error {
			return fixture.deleteChannel(room)
		}},
	}
	for _, step := range cases {
		held := fixture.holdChannel(step.lower)
		done := make(chan error, 1)
		go func() { done <- step.call() }()
		fixture.waitForLockWaiters(1)
		if _, err := held.Exec(context.Background(), `SELECT id FROM channels WHERE id = $1 FOR UPDATE NOWAIT`, step.higher); err != nil {
			t.Errorf("%s: it holds the higher row while it waits on the lower: %v", step.name, err)
		}
		if err := held.Rollback(context.Background()); err != nil {
			t.Fatal(err)
		}
		if err := <-done; err != nil {
			t.Errorf("%s: %v", step.name, err)
		}
	}
	if fixture.load(inFirst.Id).GetEvent().GetScheduledEvent().Place != nil {
		t.Error("the event still names the deleted room")
	}
}

// Events being created in, and moved to, a room while it is deleted:
// every call ends, none in a deadlock, and no event is left naming a
// room that is gone.
func TestRoomDeleteRacesEventWrites(t *testing.T) {
	fixture := newSystemRows(t)
	const rounds = 8
	// A room below the fixture's second channel and above its first, in
	// each round, so both orders of channel and room are raced.
	for round := range rounds {
		room := fixture.voiceRoom(fmt.Sprintf("room-%d", round), false)
		second := fixture.textChannel(fmt.Sprintf("films-%d", round))
		seeded := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Place: inRoom(room)})
		movable := fixture.event(fixture.cat, &chatv1.CreateEventRequest{ChannelId: second})
		move := editOf(movable)
		move.Place = inRoom(room)
		retitle := editOf(seeded)
		retitle.Title = "Film night"
		calls := map[string]func() error{
			"delete the room": func() error { return fixture.deleteChannel(room) },
			"create below": func() error {
				_, err := fixture.createEvent(fixture.bea, &chatv1.CreateEventRequest{Place: inRoom(room)})
				return err
			},
			"create above": func() error {
				_, err := fixture.createEvent(fixture.bea, &chatv1.CreateEventRequest{ChannelId: second, Place: inRoom(room)})
				return err
			},
			"move above":    func() error { _, err := fixture.updateEvent(fixture.cat, move); return err },
			"retitle below": func() error { _, err := fixture.updateEvent(fixture.cat, retitle); return err },
		}
		errs := map[string]error{}
		var guard sync.Mutex
		var wg sync.WaitGroup
		for name, call := range calls {
			wg.Add(1)
			go func() {
				defer wg.Done()
				err := call()
				guard.Lock()
				errs[name] = err
				guard.Unlock()
			}()
		}
		wg.Wait()
		for name, err := range errs {
			switch {
			case err == nil:
			case db.HasCode(err, deadlockDetected):
				t.Errorf("round %d, %s: deadlock: %v", round, name, err)
			case name == "delete the room":
				t.Errorf("round %d, %s: %v", round, name, err)
			case connect.CodeOf(err) != connect.CodeNotFound:
				// The room went first: the write is told it is not found.
				t.Errorf("round %d, %s: err = %v, want nil or NotFound", round, name, err)
			}
		}
		var naming int
		if err := fixture.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM scheduled_events WHERE voice_channel_id = $1`, room).Scan(&naming); err != nil || naming != 0 {
			t.Errorf("round %d: %d events still name the deleted room (%v)", round, naming, err)
		}
	}
}
