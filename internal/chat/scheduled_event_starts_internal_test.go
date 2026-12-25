package chat

import (
	"context"
	"fmt"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// An event's start (docs/architecture/messaging.md → Events): the line
// posted, who hears of it, which events get none, a late run, and two
// runs at once.

// startEvents runs one start delivery as of at, and fails the test if it
// does.
func (f *systemRows) startEvents(at time.Time) EventStartReport {
	f.t.Helper()
	report, err := f.svc.DeliverEventStarts(context.Background(), at)
	if err != nil {
		f.t.Fatal(err)
	}
	return report
}

type startLine struct{ id, authorID, content, data, cardID string }

// startLines are a channel's live start lines, oldest first.
func (f *systemRows) startLines(channelID string) []startLine {
	f.t.Helper()
	rows, err := f.pool.Query(context.Background(),
		`SELECT id, author_id, content, data::text, reference_message_id FROM messages
		 WHERE channel_id = $1 AND kind = $2 AND deleted_at IS NULL ORDER BY seq`, channelID, kindEventStarted)
	if err != nil {
		f.t.Fatal(err)
	}
	defer rows.Close()
	var out []startLine
	for rows.Next() {
		var row startLine
		if err := rows.Scan(&row.id, &row.authorID, &row.content, &row.data, &row.cardID); err != nil {
			f.t.Fatal(err)
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		f.t.Fatal(err)
	}
	return out
}

// startHandled says whether an event's start was posted or skipped.
func (f *systemRows) startHandled(cardID string) bool {
	f.t.Helper()
	var handled bool
	if err := f.pool.QueryRow(context.Background(),
		`SELECT started_at IS NOT NULL FROM scheduled_events WHERE message_id = $1`, cardID).Scan(&handled); err != nil {
		f.t.Fatal(err)
	}
	return handled
}

// startOf is when a card's event starts.
func startOf(card *chatv1.Message) time.Time {
	return card.GetEvent().GetScheduledEvent().GetStartsAt().AsTime()
}

func describeStarts(report EventStartReport) string {
	return fmt.Sprintf("%d delivered, %d skipped, %d failed", report.Delivered, report.Skipped, report.Failed)
}

// namesOnly says whether a row names exactly these people, in any order.
func namesOnly(row *chatv1.Message, people ...context.Context) bool {
	got, want := slices.Sorted(slices.Values(row.MentionUserIds)), ids(people...)
	slices.Sort(want)
	return slices.Equal(got, want)
}

// answer is person answering an event, which must succeed.
func (f *systemRows) answer(person context.Context, cardID string, response chatv1.EventResponse) {
	f.t.Helper()
	if _, err := f.respond(person, cardID, response); err != nil {
		f.t.Fatal(err)
	}
}

// Nothing is posted before an event's start. At its start one line is
// posted by its creator: kind 11 about the card, the title in content,
// the title and the place in data, not quiet. It is published as it is
// listed, becomes the channel's last message and is unread for everyone,
// its creator included: nobody's read marker moves. Everyone going is
// named on it and alerted as a mention alerts them, the creator among
// them, previewed "Event starting: " and the title as typed, in the feed
// and for a push. Someone who can't go is not.
func TestEventStartIsDelivered(t *testing.T) {
	fixture := newSystemRows(t)
	const title = "*Movie* night"
	card := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: title})
	fixture.answer(fixture.bea, card.Id, going)
	fixture.answer(fixture.cat, card.Id, notGoing)
	for _, reader := range []context.Context{fixture.ada, fixture.bea, fixture.cat} {
		fixture.markRead(reader, fixture.channel.ID)
	}
	space := fixture.subscribeSpace()
	adaID := authctx.UserID(fixture.ada)

	if report := fixture.startEvents(startOf(card).Add(-time.Second)); report != (EventStartReport{}) || fixture.startHandled(card.Id) {
		t.Fatalf("a second before its start: %s; want nothing done", describeStarts(report))
	}
	if report := fixture.startEvents(startOf(card)); report != (EventStartReport{Delivered: 1}) {
		t.Fatalf("at its start: %s, want one delivered", describeStarts(report))
	}
	if !fixture.startHandled(card.Id) {
		t.Error("the event is not marked started")
	}
	lines := fixture.startLines(fixture.channel.ID)
	wantData := fmt.Sprintf(`{"place": {"address": "12 Porch Lane"}, "title": "*Movie* night", "starts_at": %q}`,
		startOf(card).UTC().Format(time.RFC3339))
	if len(lines) != 1 || lines[0].authorID != adaID || lines[0].content != title || lines[0].cardID != card.Id || lines[0].data != wantData {
		t.Fatalf("lines = %+v, want one by ada about the card holding the title and the place", lines)
	}

	listed := fixture.listed(fixture.bea)
	posted := listed[len(listed)-1]
	started := posted.GetEvent().GetEventStarted()
	if posted.Id != lines[0].id || started.GetTitle() != title || started.GetPlace().GetAddress() != "12 Porch Lane" ||
		posted.Quiet || posted.Author.GetId() != adaID || posted.Reference.GetMessageId() != card.Id ||
		!namesOnly(posted, fixture.ada, fixture.bea) {
		t.Errorf("listed row = %v, want ada's start line about the card naming ada and bea", posted)
	}
	heard := publishedSoFar(space)
	if len(heard) != 1 || !proto.Equal(heard[0].GetMessageCreated(), posted) {
		t.Errorf("the space heard %v, want one message_created of the row as listed", heard)
	}
	for name, person := range map[string]context.Context{"the creator": fixture.ada, "someone going": fixture.bea} {
		state := fixture.state(person)
		if state.unread != 1 || state.lastMessageID != posted.Id || state.channelAlerts != 1 || state.spaceAlerts != 1 {
			t.Errorf("%s: state = %+v, want one unread, the line last and one alert", name, state)
		}
		items := fixture.activity(person)
		if len(items) != 1 || items[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_MENTION || items[0].MessageId != posted.Id ||
			items[0].Actor.GetId() != adaID || items[0].Preview != "Event starting: "+title {
			t.Fatalf("%s: activity = %v, want one mention by ada previewing the start", name, items)
		}
		pending, err := fixture.svc.PendingActivity(context.Background(), authctx.UserID(person), items[0].Id, nil)
		if err != nil || pending.GetPreview() != "Event starting: "+title {
			t.Errorf("%s: a push would preview %q, %v", name, pending.GetPreview(), err)
		}
	}
	if state := fixture.state(fixture.cat); state.unread != 1 || state.channelAlerts != 0 || state.spaceAlerts != 0 {
		t.Errorf("someone who can't go: state = %+v, want one unread and no alert", state)
	}
	if items := fixture.activity(fixture.cat); len(items) != 0 {
		t.Errorf("someone who can't go has activity: %v", items)
	}
	// A second run finds nothing to do.
	if report := fixture.startEvents(startOf(card).Add(time.Minute)); report != (EventStartReport{}) || len(fixture.startLines(fixture.channel.ID)) != 1 {
		t.Errorf("a second run: %s, want nothing done", describeStarts(report))
	}
}

// The line stores the place as it is at the start: a voice room by its
// id, a link, and nothing once the room is gone.
func TestEventStartLineHoldsThePlace(t *testing.T) {
	fixture := newSystemRows(t)
	room, gone := fixture.voiceRoom("lounge", false), fixture.voiceRoom("attic", false)
	inLounge := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "In the lounge", Place: inRoom(room)})
	online := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Online", Place: atLink("https://example.com/watch")})
	nowhere := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Nowhere", Place: inRoom(gone)})
	if _, err := fixture.svc.DeleteChannel(fixture.ada, connect.NewRequest(&chatv1.DeleteChannelRequest{ChannelId: gone})); err != nil {
		t.Fatal(err)
	}
	if report := fixture.startEvents(startOf(inLounge)); report != (EventStartReport{Delivered: 3}) {
		t.Fatalf("at their start: %s, want three delivered", describeStarts(report))
	}
	places := map[string]*chatv1.EventPlace{}
	for _, row := range fixture.listed(fixture.bea) {
		if started := row.GetEvent().GetEventStarted(); started != nil {
			places[row.Reference.GetMessageId()] = started.Place
		}
	}
	if places[inLounge.Id].GetVoiceChannelId() != room || places[online.Id].GetLink() != "https://example.com/watch" || places[nowhere.Id] != nil {
		t.Errorf("places = %v, want the room, the link and none", places)
	}
}

// An event that was cancelled, one whose card was deleted and one whose
// start was already handled get no line, and neither does one whose
// channel is gone by the time the run reaches it.
func TestEventStartSkipsWhatIsNotDue(t *testing.T) {
	fixture := newSystemRows(t)
	ctx := context.Background()
	cancelled := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Cancelled"})
	fixture.setEvent(cancelled.Id, "cancelled_at = now(), cancelled_by = $2", authctx.UserID(fixture.ada))
	deleted := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Deleted"})
	if err := fixture.remove(fixture.ada, deleted.Id); err != nil {
		t.Fatal(err)
	}
	started := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Started"})
	fixture.setEvent(started.Id, "started_at = now()")
	// A tombstone that kept its event row, which a delete never leaves.
	slipped := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Slipped"})
	if _, err := fixture.pool.Exec(ctx, `UPDATE messages SET deleted_at = now() WHERE id = $1`, slipped.Id); err != nil {
		t.Fatal(err)
	}
	at := startOf(started).Add(time.Minute)

	if report := fixture.startEvents(at); report != (EventStartReport{}) {
		t.Errorf("the run: %s, want nothing done", describeStarts(report))
	}
	// A run that read the tombstone as due before it was one marks it
	// done and posts nothing.
	outcome, err := fixture.svc.deliverEventStart(ctx, dbgen.ListDueEventStartsRow{MessageID: slipped.Id, ChannelID: fixture.channel.ID}, at)
	if err != nil || outcome != eventStartSkipped || !fixture.startHandled(slipped.Id) {
		t.Errorf("a deleted card that kept its event: outcome %d, %v; want it skipped and marked", outcome, err)
	}
	// So does one for an event that was cancelled since the run listed it.
	outcome, err = fixture.svc.deliverEventStart(ctx, dbgen.ListDueEventStartsRow{MessageID: cancelled.Id, ChannelID: fixture.channel.ID}, at)
	if err != nil || outcome != eventStartGone || fixture.startHandled(cancelled.Id) {
		t.Errorf("a cancelled event: outcome %d, %v; want it left alone", outcome, err)
	}
	if lines := fixture.startLines(fixture.channel.ID); len(lines) != 0 {
		t.Errorf("lines posted: %+v, want none", lines)
	}

	side := fixture.textChannel("side-porch")
	orphan := fixture.event(fixture.ada, &chatv1.CreateEventRequest{ChannelId: side})
	if _, err := fixture.svc.DeleteChannel(fixture.ada, connect.NewRequest(&chatv1.DeleteChannelRequest{ChannelId: side})); err != nil {
		t.Fatal(err)
	}
	outcome, err = fixture.svc.deliverEventStart(ctx, dbgen.ListDueEventStartsRow{MessageID: orphan.Id, ChannelID: side}, at)
	if err != nil || outcome != eventStartGone {
		t.Errorf("an event whose channel is gone: outcome %d, %v; want nothing done and no failure", outcome, err)
	}
}

// A run that comes late delivers while the event is still happening: to
// its end, or for an hour when it has none. Once it is over the event is
// marked done and nothing is posted, so no later run takes it again.
func TestLateEventStart(t *testing.T) {
	fixture := newSystemRows(t)
	starts := time.Now().Add(2 * time.Hour).Truncate(time.Minute)
	ends := starts.Add(3 * time.Hour)
	planned := func(title string, withEnd bool) *chatv1.Message {
		req := &chatv1.CreateEventRequest{Title: title, StartsAt: timestamppb.New(starts)}
		if withEnd {
			req.EndsAt = timestamppb.New(ends)
		}
		card := fixture.event(fixture.ada, req)
		fixture.answer(fixture.bea, card.Id, going)
		return card
	}

	for name, tc := range map[string]struct {
		withEnd bool
		at      time.Time
		want    EventStartReport
	}{
		"within its hour":      {false, starts.Add(59 * time.Minute), EventStartReport{Delivered: 1}},
		"at the hour's end":    {false, starts.Add(time.Hour), EventStartReport{Skipped: 1}},
		"just before its end":  {true, ends.Add(-time.Second), EventStartReport{Delivered: 1}},
		"at its end":           {true, ends, EventStartReport{Skipped: 1}},
		"long after it ended":  {true, ends.Add(72 * time.Hour), EventStartReport{Skipped: 1}},
		"a day late, no end":   {false, starts.Add(24 * time.Hour), EventStartReport{Skipped: 1}},
		"two hours in, an end": {true, starts.Add(2 * time.Hour), EventStartReport{Delivered: 1}},
	} {
		card := planned(name, tc.withEnd)
		before := len(fixture.activity(fixture.bea))
		if report := fixture.startEvents(tc.at); report != tc.want {
			t.Errorf("%s: %s, want %s", name, describeStarts(report), describeStarts(tc.want))
		}
		if !fixture.startHandled(card.Id) {
			t.Errorf("%s: the event is not marked done", name)
		}
		posted := int64(len(fixture.liveRowsAbout(card.Id)))
		told := int64(len(fixture.activity(fixture.bea)) - before)
		if posted != tc.want.Delivered || told != tc.want.Delivered {
			t.Errorf("%s: %d lines posted and %d people told, want %d of each", name, posted, told, tc.want.Delivered)
		}
		if report := fixture.startEvents(tc.at.Add(time.Minute)); report != (EventStartReport{}) {
			t.Errorf("%s: the next run: %s, want nothing done", name, describeStarts(report))
		}
	}
}

// In a private channel the line goes to its people and not the space,
// and names only the people going who can read the channel at the start:
// someone taken out of it since they answered is not named or told.
func TestEventStartFollowsChannelReaders(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.privateRoom(fixture.ada, fixture.bea, fixture.cat)
	card := fixture.event(fixture.ada, &chatv1.CreateEventRequest{})
	fixture.answer(fixture.bea, card.Id, going)
	fixture.answer(fixture.cat, card.Id, going)
	if err := fixture.removePerson(fixture.ada, fixture.cat); err != nil {
		t.Fatal(err)
	}
	space, toBea, toCat := fixture.subscribeSpace(), fixture.subscribeUser(fixture.bea), fixture.subscribeUser(fixture.cat)

	if report := fixture.startEvents(startOf(card)); report != (EventStartReport{Delivered: 1}) {
		t.Fatalf("at its start: %s, want one delivered", describeStarts(report))
	}
	lines := fixture.startLines(fixture.channel.ID)
	if len(lines) != 1 {
		t.Fatalf("%d lines, want one", len(lines))
	}
	posted := fixture.load(lines[0].id)
	if !namesOnly(posted, fixture.ada, fixture.bea) {
		t.Errorf("the line names %v, want ada and bea", posted.MentionUserIds)
	}
	if heard := publishedSoFar(space); len(heard) != 0 {
		t.Errorf("a private channel's line reached the space: %v", heard)
	}
	if heard := publishedSoFar(toCat); len(heard) != 0 {
		t.Errorf("someone outside the channel heard %v", heard)
	}
	// A member going hears the line and their alert.
	var line, item int
	for _, event := range publishedSoFar(toBea) {
		switch {
		case event.GetMessageCreated().GetId() == posted.Id:
			line++
		case event.GetActivityItemCreated().GetItem().GetMessageId() == posted.Id:
			item++
		}
	}
	if line != 1 || item != 1 {
		t.Errorf("a member going heard the line %d times and an alert %d times, want once each", line, item)
	}
	if items := fixture.activity(fixture.bea); len(items) != 1 {
		t.Errorf("a member going has %d activity items, want one", len(items))
	}
	if items := fixture.activity(fixture.cat); len(items) != 0 {
		t.Errorf("someone outside the channel has activity: %v", items)
	}
}

// Blocks follow the line's author: someone going who has blocked the
// creator gets no alert and no count, while the line still names them.
func TestEventStartLeavesOutWhoBlockedTheCreator(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.event(fixture.ada, &chatv1.CreateEventRequest{})
	fixture.answer(fixture.bea, card.Id, going)
	fixture.answer(fixture.cat, card.Id, going)
	if _, err := fixture.svc.BlockUser(fixture.bea, connect.NewRequest(&chatv1.BlockUserRequest{UserId: authctx.UserID(fixture.ada)})); err != nil {
		t.Fatal(err)
	}
	if report := fixture.startEvents(startOf(card)); report != (EventStartReport{Delivered: 1}) {
		t.Fatalf("at its start: %s, want one delivered", describeStarts(report))
	}
	if items := fixture.activity(fixture.bea); len(items) != 0 {
		t.Errorf("someone who blocked the creator has activity: %v", items)
	}
	if state := fixture.state(fixture.bea); state.channelAlerts != 0 || state.spaceAlerts != 0 {
		t.Errorf("someone who blocked the creator: state = %+v, want no alert", state)
	}
	if items := fixture.activity(fixture.cat); len(items) != 1 {
		t.Errorf("someone else going has %d activity items, want one", len(items))
	}
}

// Nothing asks what the creator may do at the start: the line is posted
// in their name after they have left the space, and the people going are
// told. The creator, no longer a reader, is not named.
func TestEventStartAfterItsCreatorLeft(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{})
	fixture.answer(fixture.bea, card.Id, going)
	if _, err := fixture.svc.LeaveSpace(fixture.cat, connect.NewRequest(&chatv1.LeaveSpaceRequest{SpaceId: fixture.spaceID})); err != nil {
		t.Fatal(err)
	}
	if report := fixture.startEvents(startOf(card)); report != (EventStartReport{Delivered: 1}) {
		t.Fatalf("at its start: %s, want one delivered", describeStarts(report))
	}
	lines := fixture.startLines(fixture.channel.ID)
	if len(lines) != 1 || lines[0].authorID != authctx.UserID(fixture.cat) {
		t.Fatalf("lines = %+v, want one by the creator", lines)
	}
	if posted := fixture.load(lines[0].id); !namesOnly(posted, fixture.bea) {
		t.Errorf("the line names %v, want bea alone", posted.MentionUserIds)
	}
	if items := fixture.activity(fixture.bea); len(items) != 1 || items[0].Preview != "Event starting: Movie night" {
		t.Errorf("someone going: activity = %v, want the start", items)
	}
}

// One event whose line cannot be posted does not stop the rest of the
// run: it is logged and stays due, the others are delivered, and the run
// fails so that it shows.
func TestFailingEventStartDoesNotStopTheRest(t *testing.T) {
	fixture := newSystemRows(t)
	ctx := context.Background()
	if _, err := fixture.pool.Exec(ctx, `
		CREATE FUNCTION test_start_line() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			IF NEW.kind = 11 AND NEW.content = 'refused' THEN RAISE EXCEPTION 'refused by the test'; END IF;
			RETURN NEW;
		END $$;
		CREATE TRIGGER test_start_line BEFORE INSERT ON messages
		FOR EACH ROW EXECUTE FUNCTION test_start_line()`); err != nil {
		t.Fatal(err)
	}
	refused := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "refused"})
	fine := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Movie night"})

	report, err := fixture.svc.DeliverEventStarts(ctx, startOf(fine))
	if err == nil || report != (EventStartReport{Delivered: 1, Failed: 1}) {
		t.Fatalf("the run: %s, err %v; want one delivered, one failed and an error", describeStarts(report), err)
	}
	if lines := fixture.startLines(fixture.channel.ID); len(lines) != 1 || lines[0].cardID != fine.Id {
		t.Errorf("lines = %+v, want the one that could be posted", lines)
	}
	if fixture.startHandled(refused.Id) || !fixture.startHandled(fine.Id) {
		t.Error("want the failed event still due and the other marked started")
	}
	if _, err := fixture.pool.Exec(ctx, `DROP TRIGGER test_start_line ON messages`); err != nil {
		t.Fatal(err)
	}
	if report := fixture.startEvents(startOf(fine)); report != (EventStartReport{Delivered: 1}) {
		t.Errorf("the next run: %s, want the one that failed delivered", describeStarts(report))
	}
}

// Two dispatchers that run at once post each event's line once: the one
// that holds the channel claims it, and the other finds it claimed.
func TestTwoDispatchersStartEachEventOnce(t *testing.T) {
	fixture := newSystemRows(t)
	const perChannel = 12
	channels := []string{fixture.channel.ID, fixture.textChannel("side-porch")}
	var cards []string
	for _, channelID := range channels {
		for index := range perChannel {
			card := fixture.event(fixture.ada, &chatv1.CreateEventRequest{ChannelId: channelID, Title: fmt.Sprintf("event %d", index)})
			fixture.answer(fixture.bea, card.Id, going)
			cards = append(cards, card.Id)
		}
	}
	at := time.Now().Add(2*time.Hour + time.Minute)
	var delivered atomic.Int64
	var wg sync.WaitGroup
	failures := make(chan error, 4)
	for range 4 {
		wg.Go(func() {
			report, err := fixture.svc.DeliverEventStarts(context.Background(), at)
			delivered.Add(report.Delivered)
			if err != nil || report.Skipped != 0 {
				failures <- fmt.Errorf("%s: %v", describeStarts(report), err)
			}
		})
	}
	wg.Wait()
	close(failures)
	for err := range failures {
		t.Errorf("a dispatcher: %v", err)
	}
	if got := delivered.Load(); got != int64(len(cards)) {
		t.Errorf("the dispatchers report %d delivered between them, want %d", got, len(cards))
	}
	for _, cardID := range cards {
		if about := fixture.liveRowsAbout(cardID); len(about) != 1 {
			t.Errorf("card %s has %d lines, want one", cardID, len(about))
		}
	}
	// Each person going was told once per event.
	if items := fixture.activity(fixture.bea); len(items) != len(cards) {
		t.Errorf("someone going has %d activity items, want %d", len(items), len(cards))
	}
}
