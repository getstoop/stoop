package chat

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// Cancelling an event, and who may delete its card when
// (docs/architecture/messaging.md → Events).

func (f *systemRows) cancelEvent(actor context.Context, cardID string) (*chatv1.Message, error) {
	res, err := f.svc.CancelEvent(actor, connect.NewRequest(&chatv1.CancelEventRequest{MessageId: cardID}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Message, nil
}

// The creator cancels: the card stays, says when and by whom and counts
// the change; one line by the creator says so and tells everyone going
// but them. The card is stamped first and the line next. A cancelled
// event takes no answer, no edit and no second cancel.
func TestCancelEventByItsCreator(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.goingAndNot(&chatv1.CreateEventRequest{Title: "Movie night"})
	space := fixture.subscribeSpace()
	before := fixture.channelRow(fixture.channel.ID).Seq
	asked := time.Now().Add(-time.Second)

	answered, err := fixture.cancelEvent(fixture.cat, card.Id)
	if err != nil {
		t.Fatal(err)
	}
	event := answered.GetEvent().GetScheduledEvent()
	if event.CancelledAt == nil || event.CancelledAt.AsTime().Before(asked) || event.CancelledBy.GetId() != authctx.UserID(fixture.cat) ||
		event.Revision != 1 || answered.Deleted || answers(answered) != "going:cat,ada cant:bea" {
		t.Errorf("the cancelled card = %v, want when and by whom, counted, its answers kept", answered)
	}
	lines := fixture.changeLines(card.Id)
	if len(lines) != 1 {
		t.Fatalf("%d change lines, want one", len(lines))
	}
	line := lines[0]
	change := line.GetEvent().GetEventChanged()
	if !change.Cancelled || change.TimeChanged || change.PlaceChanged || change.StartsAt != nil || change.Place != nil ||
		change.Title != "Movie night" || line.Content != "Movie night" ||
		line.Author.GetId() != authctx.UserID(fixture.cat) || line.Reference.GetMessageId() != card.Id {
		t.Errorf("the line = %v, want a cancel and nothing else, by cat, about the card", line)
	}
	if !slices.Equal(line.MentionUserIds, sortedIDs(fixture.ada)) {
		t.Errorf("mentioned = %v, want ada alone", line.MentionUserIds)
	}
	heard := heardRows(space)
	if len(heard) != 2 || heard[0].kind != "message_updated" || heard[0].seq != before+1 || !proto.Equal(heard[0].message, answered) ||
		heard[1].kind != "message_created" || heard[1].id != line.Id || heard[1].seq != before+2 {
		t.Errorf("published %v, want the card at %d then the line at %d", heard, before+1, before+2)
	}
	items := fixture.itemsAbout(fixture.ada, line.Id, chatv1.ActivityKind_ACTIVITY_KIND_MENTION)
	if len(items) != 1 || items[0].Preview != "Event cancelled: Movie night" {
		t.Errorf("ada's items about the line = %v, want one mention previewing the cancel", items)
	}
	for _, untold := range []context.Context{fixture.bea, fixture.cat} {
		if items := fixture.activity(untold); len(items) != 0 {
			t.Errorf("someone not going, or the canceller, was told: %v", items)
		}
	}
	if state := fixture.state(fixture.cat); state.unread != 0 {
		t.Errorf("the canceller has %d unread after their own line, want none", state.unread)
	}
	if state := fixture.state(fixture.ada); state.channelAlerts != 1 {
		t.Errorf("someone going has %d alerts in the channel after the cancel, want 1", state.channelAlerts)
	}

	if _, err := fixture.cancelEvent(fixture.cat, card.Id); connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, errEventCancelled) {
		t.Errorf("a second cancel: err = %v, want the cancelled refusal", err)
	}
	if _, err := fixture.respond(fixture.bea, card.Id, chatv1.EventResponse_EVENT_RESPONSE_GOING); !errors.Is(err, errEventCancelled) {
		t.Errorf("answering a cancelled event: err = %v, want the cancelled refusal", err)
	}
	if after := fixture.channelRow(fixture.channel.ID).Seq; after != before+2 {
		t.Errorf("the channel's seq = %d, want %d: a refused cancel takes none", after, before+2)
	}
	listed, err := fixture.svc.ListEvents(fixture.bea, connect.NewRequest(&chatv1.ListEventsRequest{SpaceId: fixture.spaceID}))
	if err != nil || len(listed.Msg.Messages) != 0 {
		t.Errorf("the space still lists %d events (%v), want none", len(listed.Msg.GetMessages()), err)
	}
}

// Someone with messages.moderate cancels another person's event, and
// the creator is told when going. Anyone else is refused, and nobody
// cancels an event that is over. One that is happening can be cancelled.
func TestCancelEventByOthers(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Movie night"})
	if _, err := fixture.cancelEvent(fixture.bea, card.Id); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("another member cancelling: err = %v, want PermissionDenied", err)
	}
	if _, err := fixture.cancelEvent(fixture.stranger("dee"), card.Id); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("a stranger cancelling: err = %v, want PermissionDenied", err)
	}
	plain := fixture.send(fixture.cat, &chatv1.SendMessageRequest{Content: "hello"})
	if _, err := fixture.cancelEvent(fixture.cat, plain.Id); !errors.Is(err, errNotAnEvent) {
		t.Errorf("cancelling a message: err = %v, want the not-an-event refusal", err)
	}

	// Happening now.
	fixture.setEvent(card.Id, "starts_at = $2", time.Now().Add(-10*time.Minute))
	answered, err := fixture.cancelEvent(fixture.ada, card.Id)
	if err != nil {
		t.Fatalf("a moderator cancelling an event that is happening: %v", err)
	}
	if by := answered.GetEvent().GetScheduledEvent().CancelledBy; by.GetId() != authctx.UserID(fixture.ada) {
		t.Errorf("cancelled by %v, want ada", by)
	}
	lines := fixture.changeLines(card.Id)
	if len(lines) != 1 || lines[0].Author.GetId() != authctx.UserID(fixture.ada) ||
		!slices.Equal(lines[0].MentionUserIds, sortedIDs(fixture.cat)) {
		t.Fatalf("the lines = %v, want one by ada telling cat, who is going", lines)
	}
	if items := fixture.itemsAbout(fixture.cat, lines[0].Id, chatv1.ActivityKind_ACTIVITY_KIND_MENTION); len(items) != 1 {
		t.Errorf("the creator's items about the cancel = %v, want one", items)
	}

	over := fixture.event(fixture.cat, &chatv1.CreateEventRequest{})
	fixture.setEvent(over.Id, "starts_at = $2", time.Now().Add(-2*time.Hour))
	for name, actor := range map[string]context.Context{"its creator": fixture.cat, "a moderator": fixture.ada} {
		if _, err := fixture.cancelEvent(actor, over.Id); connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, errEventOver) {
			t.Errorf("%s cancelling an event that is over: err = %v, want the over refusal", name, err)
		}
	}
}

// Its creator cannot delete the card of an event that is upcoming or
// happening; once it is over or cancelled they can. A delete takes the
// event, its answers and the lines about it.
func TestCreatorDeletesAnEventOnlyOnceItIsDone(t *testing.T) {
	fixture := newSystemRows(t)
	refused := func(name, cardID string) {
		t.Helper()
		err := fixture.remove(fixture.cat, cardID)
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, errCancelFirst) {
			t.Errorf("its creator deleting %s: err = %v, want FailedPrecondition", name, err)
		}
		if events, _ := fixture.eventRows(cardID); events != 1 || fixture.load(cardID).Deleted {
			t.Errorf("%s was deleted by the refused delete", name)
		}
	}
	gone := func(name, cardID string) {
		t.Helper()
		if err := fixture.remove(fixture.cat, cardID); err != nil {
			t.Errorf("its creator deleting %s: %v", name, err)
		}
		if events, responses := fixture.eventRows(cardID); events != 0 || responses != 0 {
			t.Errorf("%s left %d event rows and %d answers", name, events, responses)
		}
		if left := fixture.liveRowsAbout(cardID); len(left) != 0 {
			t.Errorf("%s left live rows about it: %v", name, left)
		}
	}

	card := fixture.goingAndNot(&chatv1.CreateEventRequest{})
	refused("an upcoming event", card.Id)
	fixture.setEvent(card.Id, "starts_at = $2", time.Now().Add(-10*time.Minute))
	refused("an event that is happening", card.Id)
	fixture.setEvent(card.Id, "starts_at = $2", time.Now().Add(-2*time.Hour))
	gone("an event that is over", card.Id)

	// A card whose event row is missing has nothing to cancel.
	orphan := fixture.event(fixture.cat, &chatv1.CreateEventRequest{})
	if _, err := fixture.pool.Exec(context.Background(), `DELETE FROM scheduled_events WHERE message_id = $1`, orphan.Id); err != nil {
		t.Fatal(err)
	}
	gone("a card with no event row", orphan.Id)

	cancelled := fixture.goingAndNot(&chatv1.CreateEventRequest{})
	if _, err := fixture.cancelEvent(fixture.cat, cancelled.Id); err != nil {
		t.Fatal(err)
	}
	gone("a cancelled event, with its cancel line", cancelled.Id)
}

// A moderator deletes an event whatever its state, their own included,
// and the delete takes the event, its answers, its start line and its
// change lines.
func TestModeratorDeletesAnEventAtAnyTime(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.goingAndNot(&chatv1.CreateEventRequest{Title: "Movie night"})
	req := editOf(card)
	req.Place = atAddress("The other porch")
	if _, err := fixture.updateEvent(fixture.cat, req); err != nil {
		t.Fatal(err)
	}
	fixture.record(fixture.cat, fixture.channel, eventStarted{EventID: card.Id, Title: "Movie night"})
	if about := fixture.liveRowsAbout(card.Id); len(about) != 2 {
		t.Fatalf("%d live rows about the card, want its change line and its start line", len(about))
	}
	if err := fixture.remove(fixture.ada, card.Id); err != nil {
		t.Fatalf("a moderator deleting an upcoming event: %v", err)
	}
	if events, responses := fixture.eventRows(card.Id); events != 0 || responses != 0 {
		t.Errorf("after the delete: %d event rows and %d answers, want none", events, responses)
	}
	if left := fixture.liveRowsAbout(card.Id); len(left) != 0 {
		t.Errorf("rows about the deleted card are still live: %v", left)
	}
	if listed := fixture.listed(fixture.bea); len(listed) != 0 {
		t.Errorf("the channel still lists %v", messageIDs(listed))
	}

	own := fixture.event(fixture.ada, &chatv1.CreateEventRequest{})
	if err := fixture.remove(fixture.ada, own.Id); err != nil {
		t.Errorf("a moderator deleting their own upcoming event: %v", err)
	}
}
