package chat

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// Editing an event (docs/architecture/messaging.md → Events).

func (f *systemRows) updateEvent(actor context.Context, req *chatv1.UpdateEventRequest) (*chatv1.Message, error) {
	res, err := f.svc.UpdateEvent(actor, connect.NewRequest(req))
	if err != nil {
		return nil, err
	}
	return res.Msg.Message, nil
}

// editOf is the edit that changes nothing: the card as it stands.
func editOf(card *chatv1.Message) *chatv1.UpdateEventRequest {
	event := card.GetEvent().GetScheduledEvent()
	return &chatv1.UpdateEventRequest{
		MessageId: card.Id, Title: event.Title, Details: event.Details,
		StartsAt: event.StartsAt, EndsAt: event.EndsAt, Place: event.Place,
	}
}

// changeLines are the live change lines about a card, oldest first, as a
// reader is sent them.
func (f *systemRows) changeLines(cardID string) []*chatv1.Message {
	f.t.Helper()
	var lines []*chatv1.Message
	for _, id := range f.liveRowsAbout(cardID) {
		if row := f.load(id); row.GetEvent().GetEventChanged() != nil {
			lines = append(lines, row)
		}
	}
	return lines
}

// goingAndNot is an event by cat that ada is going to and bea is not.
func (f *systemRows) goingAndNot(req *chatv1.CreateEventRequest) *chatv1.Message {
	f.t.Helper()
	card := f.event(f.cat, req)
	if _, err := f.respond(f.ada, card.Id, chatv1.EventResponse_EVENT_RESPONSE_GOING); err != nil {
		f.t.Fatal(err)
	}
	if _, err := f.respond(f.bea, card.Id, chatv1.EventResponse_EVENT_RESPONSE_NOT_GOING); err != nil {
		f.t.Fatal(err)
	}
	return f.load(card.Id)
}

// A changed title or details changes the card alone: one seq, one
// message_updated, the edit counted, no line, nobody told, and the card
// is not marked edited.
func TestUpdateEventTitleAndDetails(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.goingAndNot(&chatv1.CreateEventRequest{Title: "Movie night"})
	space := fixture.subscribeSpace()
	steps := []struct {
		name   string
		change func(req *chatv1.UpdateEventRequest)
	}{
		{"the title", func(req *chatv1.UpdateEventRequest) { req.Title = "  Film night " }},
		{"the details", func(req *chatv1.UpdateEventRequest) { req.Details = "Bring snacks.\nDoors at seven." }},
	}
	for index, step := range steps {
		before := fixture.channelRow(fixture.channel.ID).Seq
		req := editOf(fixture.load(card.Id))
		step.change(req)
		answered, err := fixture.updateEvent(fixture.cat, req)
		if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		event := answered.GetEvent().GetScheduledEvent()
		if event.Title != "Film night" || answered.Content != "Film night" || answered.EditedAt != nil {
			t.Errorf("%s: the card reads %q in content %q, edited %v; want the new title and no edit mark", step.name, event.Title, answered.Content, answered.EditedAt)
		}
		if index == 1 && event.Details != "Bring snacks.\nDoors at seven." {
			t.Errorf("the details = %q", event.Details)
		}
		if event.Revision != int32(index+1) {
			t.Errorf("%s: revision = %d, want %d", step.name, event.Revision, index+1)
		}
		if answered.Seq != before+1 || fixture.channelRow(fixture.channel.ID).Seq != before+1 {
			t.Errorf("%s: the card's seq = %d, want the channel's next after %d and nothing more", step.name, answered.Seq, before)
		}
		heard := heardRows(space)
		if len(heard) != 1 || heard[0].kind != "message_updated" || !proto.Equal(heard[0].message, answered) {
			t.Errorf("%s: published %v, want the card once as answered", step.name, heard)
		}
		if loaded := fixture.load(card.Id); !proto.Equal(loaded, answered) {
			t.Errorf("%s: a fresh read differs from the answer", step.name)
		}
	}
	if lines := fixture.changeLines(card.Id); len(lines) != 0 {
		t.Errorf("%d change lines, want none for a title or details", len(lines))
	}
	if items := fixture.activity(fixture.ada); len(items) != 0 {
		t.Errorf("someone going was told of a title change: %v", items)
	}
	if got := answers(fixture.load(card.Id)); got != "going:cat,ada cant:bea" {
		t.Errorf("answers after the edits = %q, want them kept", got)
	}
}

// A changed time, a changed place, or both in one edit post exactly one
// line by the creator that says which, about the card, and tell everyone
// going but the creator. The card is stamped first and the line next;
// the creator has read the line.
func TestUpdateEventTimeAndPlace(t *testing.T) {
	fixture := newSystemRows(t)
	room := fixture.voiceRoom("lounge", false)
	starts := time.Now().Add(48 * time.Hour).UTC().Truncate(time.Minute)
	ends := starts.Add(90 * time.Minute)
	card := fixture.goingAndNot(&chatv1.CreateEventRequest{Title: "Movie night", StartsAt: timestamppb.New(starts)})
	space := fixture.subscribeSpace()
	later := starts.Add(24 * time.Hour)
	steps := []struct {
		name        string
		change      func(req *chatv1.UpdateEventRequest)
		time, place bool
		wantStart   time.Time
		wantEnd     *time.Time
		wantPlace   *chatv1.EventPlace
	}{
		{"a new start", func(req *chatv1.UpdateEventRequest) { req.StartsAt = timestamppb.New(later.Add(20 * time.Second)) },
			true, false, later, nil, nil},
		{"a new end", func(req *chatv1.UpdateEventRequest) { req.EndsAt = timestamppb.New(later.Add(90 * time.Minute)) },
			true, false, later, ptrTime(later.Add(90 * time.Minute)), nil},
		{"a new place", func(req *chatv1.UpdateEventRequest) { req.Place = atLink("https://example.com/watch") },
			false, true, time.Time{}, nil, atLink("https://example.com/watch")},
		{"both", func(req *chatv1.UpdateEventRequest) {
			req.StartsAt, req.EndsAt, req.Place = timestamppb.New(starts), timestamppb.New(ends), inRoom(room)
		}, true, true, starts, &ends, inRoom(room)},
	}
	for index, step := range steps {
		before := fixture.channelRow(fixture.channel.ID).Seq
		req := editOf(fixture.load(card.Id))
		step.change(req)
		answered, err := fixture.updateEvent(fixture.cat, req)
		if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		if revision := answered.GetEvent().GetScheduledEvent().Revision; revision != int32(index+1) {
			t.Errorf("%s: revision = %d, want %d", step.name, revision, index+1)
		}
		lines := fixture.changeLines(card.Id)
		if len(lines) != index+1 {
			t.Fatalf("%s: %d change lines, want one more, %d", step.name, len(lines), index+1)
		}
		line := lines[index]
		change := line.GetEvent().GetEventChanged()
		if change.Title != "Movie night" || line.Content != "Movie night" || change.Cancelled ||
			change.TimeChanged != step.time || change.PlaceChanged != step.place ||
			line.Author.GetId() != authctx.UserID(fixture.cat) || line.Reference.GetMessageId() != card.Id || line.Quiet {
			t.Errorf("%s: the line = %v, want what changed, by cat, about the card", step.name, line)
		}
		if step.time {
			if !change.StartsAt.AsTime().Equal(step.wantStart) || (step.wantEnd == nil) != (change.EndsAt == nil) ||
				(step.wantEnd != nil && !change.EndsAt.AsTime().Equal(*step.wantEnd)) {
				t.Errorf("%s: the line's times = %v to %v, want %v to %v", step.name, change.StartsAt.AsTime(), change.EndsAt, step.wantStart, step.wantEnd)
			}
		} else if change.StartsAt != nil || change.EndsAt != nil {
			t.Errorf("%s: the line carries times that did not change", step.name)
		}
		if !proto.Equal(change.Place, step.wantPlace) {
			t.Errorf("%s: the line's place = %v, want %v", step.name, change.Place, step.wantPlace)
		}
		if !slices.Equal(line.MentionUserIds, sortedIDs(fixture.ada)) {
			t.Errorf("%s: mentioned = %v, want ada alone: going, and not the one who changed it", step.name, line.MentionUserIds)
		}
		heard := heardRows(space)
		if len(heard) != 2 || heard[0].kind != "message_updated" || heard[0].id != card.Id || heard[0].seq != before+1 ||
			!proto.Equal(heard[0].message, answered) ||
			heard[1].kind != "message_created" || heard[1].id != line.Id || heard[1].seq != before+2 {
			t.Errorf("%s: published %v, want the card at %d then the line at %d", step.name, heard, before+1, before+2)
		}
		items := fixture.itemsAbout(fixture.ada, line.Id, chatv1.ActivityKind_ACTIVITY_KIND_MENTION)
		if len(items) != 1 || items[0].Preview != "Event changed: Movie night" {
			t.Errorf("%s: ada's items about the line = %v, want one mention previewing the change", step.name, items)
		}
	}
	for _, untold := range []context.Context{fixture.bea, fixture.cat} {
		if items := fixture.activity(untold); len(items) != 0 {
			t.Errorf("someone not going, or the creator, was told: %v", items)
		}
	}
	if state := fixture.state(fixture.cat); state.unread != 0 {
		t.Errorf("the creator has %d unread after their own lines, want none", state.unread)
	}
	if state := fixture.state(fixture.ada); state.channelAlerts != 4 {
		t.Errorf("someone going has %d alerts in the channel, want one a line, 4", state.channelAlerts)
	}
	if state := fixture.state(fixture.bea); state.unread == 0 || state.lastMessageID != fixture.changeLines(card.Id)[3].Id {
		t.Errorf("for someone else the channel = %+v, want the last line unread", state)
	}
	event := fixture.load(card.Id).GetEvent().GetScheduledEvent()
	if !event.StartsAt.AsTime().Equal(starts) || !event.EndsAt.AsTime().Equal(ends) || event.GetPlace().GetVoiceChannelId() != room {
		t.Errorf("the card = %v, want the last edit's times and room", event)
	}
	var unstarted bool
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT started_at IS NULL FROM scheduled_events WHERE message_id = $1`, card.Id).Scan(&unstarted); err != nil || !unstarted {
		t.Errorf("after a moved start, started_at is set (%v): the start job would skip it", err)
	}
}

func ptrTime(value time.Time) *time.Time { return &value }

// An edit that changes nothing writes nothing: no seq, no count, no
// event. A start given to the second is the same start.
func TestUpdateEventThatChangesNothing(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.goingAndNot(&chatv1.CreateEventRequest{Details: "Bring snacks."})
	space := fixture.subscribeSpace()
	before := fixture.channelRow(fixture.channel.ID).Seq
	req := editOf(card)
	req.StartsAt = timestamppb.New(req.StartsAt.AsTime().Add(30 * time.Second))
	req.Title = " " + req.Title + " "
	answered, err := fixture.updateEvent(fixture.cat, req)
	if err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(answered, card) {
		t.Errorf("the answer = %v, want the card as it stood", answered)
	}
	if after := fixture.channelRow(fixture.channel.ID).Seq; after != before {
		t.Errorf("the channel's seq went from %d to %d on an edit that changed nothing", before, after)
	}
	if heard := heardRows(space); len(heard) != 0 {
		t.Errorf("published %v, want nothing", heard)
	}
	if lines := fixture.changeLines(card.Id); len(lines) != 0 {
		t.Errorf("%d change lines, want none", len(lines))
	}
}

// Only the creator edits, only while the event is not over or cancelled,
// and under CreateEvent's rules. A start cannot move into the past, nor
// at all once it has come. A refusal writes nothing.
func TestUpdateEventRefusals(t *testing.T) {
	fixture := newSystemRows(t)
	privateRoom := fixture.voiceRoom("back-room", true)
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{})
	before := fixture.channelRow(fixture.channel.ID).Seq
	edit := func(change func(req *chatv1.UpdateEventRequest)) *chatv1.UpdateEventRequest {
		req := editOf(fixture.load(card.Id))
		change(req)
		return req
	}
	retitle := func(req *chatv1.UpdateEventRequest) { req.Title = "Film night" }

	for name, actor := range map[string]context.Context{"another member": fixture.bea, "a moderator": fixture.ada} {
		if _, err := fixture.updateEvent(actor, edit(retitle)); connect.CodeOf(err) != connect.CodePermissionDenied || !errors.Is(err, errNotEventCreator) {
			t.Errorf("%s editing: err = %v, want PermissionDenied", name, err)
		}
	}
	if _, err := fixture.updateEvent(fixture.stranger("dee"), edit(retitle)); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("a stranger editing: err = %v, want PermissionDenied", err)
	}
	plain := fixture.send(fixture.cat, &chatv1.SendMessageRequest{Content: "hello"})
	if _, err := fixture.updateEvent(fixture.cat, &chatv1.UpdateEventRequest{MessageId: plain.Id, Title: "x"}); !errors.Is(err, errNotAnEvent) {
		t.Errorf("editing a message as an event: err = %v, want the not-an-event refusal", err)
	}
	before++ // the message

	refused := []struct {
		name   string
		change func(req *chatv1.UpdateEventRequest)
		code   connect.Code
		field  string
	}{
		{"no title", func(req *chatv1.UpdateEventRequest) { req.Title = "  " }, connect.CodeInvalidArgument, "title"},
		{"long details", func(req *chatv1.UpdateEventRequest) { req.Details = strings.Repeat("d", maxEventDetailsLen+1) }, connect.CodeInvalidArgument, "details"},
		{"no start", func(req *chatv1.UpdateEventRequest) { req.StartsAt = nil }, connect.CodeInvalidArgument, "starts_at"},
		{"a start in the past", func(req *chatv1.UpdateEventRequest) { req.StartsAt = timestamppb.New(time.Now().Add(-time.Hour)) }, connect.CodeInvalidArgument, "starts_at"},
		{"a start over a year off", func(req *chatv1.UpdateEventRequest) { req.StartsAt = timestamppb.New(time.Now().AddDate(1, 0, 2)) }, connect.CodeInvalidArgument, "starts_at"},
		{"an end before the start", func(req *chatv1.UpdateEventRequest) {
			req.EndsAt = timestamppb.New(req.StartsAt.AsTime().Add(-time.Minute))
		}, connect.CodeInvalidArgument, "ends_at"},
		{"an end over 7 days on", func(req *chatv1.UpdateEventRequest) {
			req.EndsAt = timestamppb.New(req.StartsAt.AsTime().Add(maxEventLength + time.Minute))
		}, connect.CodeInvalidArgument, "ends_at"},
		{"no place", func(req *chatv1.UpdateEventRequest) { req.Place = nil }, connect.CodeInvalidArgument, "place"},
		{"a link that is not a web address", func(req *chatv1.UpdateEventRequest) { req.Place = atLink("ftp://example.com") }, connect.CodeInvalidArgument, "place.link"},
		{"a link with a zero-width character", func(req *chatv1.UpdateEventRequest) { req.Place = atLink("https://exam\u200bple.com") }, connect.CodeInvalidArgument, "place.link"},
		{"a private room they are not in", func(req *chatv1.UpdateEventRequest) { req.Place = inRoom(privateRoom) }, connect.CodeNotFound, "place.voice_channel_id"},
		{"a room that does not exist", func(req *chatv1.UpdateEventRequest) { req.Place = inRoom(uuid.NewString()) }, connect.CodeNotFound, "place.voice_channel_id"},
	}
	for _, refusal := range refused {
		_, err := fixture.updateEvent(fixture.cat, edit(refusal.change))
		if connect.CodeOf(err) != refusal.code || fieldOf(err) != refusal.field {
			t.Errorf("%s: err = %v on field %q, want %v on %q", refusal.name, err, fieldOf(err), refusal.code, refusal.field)
		}
	}

	// Happening: everything but the start still changes.
	fixture.setEvent(card.Id, "starts_at = $2", time.Now().Add(-10*time.Minute).Truncate(time.Minute))
	moved := edit(func(req *chatv1.UpdateEventRequest) { req.StartsAt = timestamppb.New(time.Now().Add(time.Hour)) })
	if _, err := fixture.updateEvent(fixture.cat, moved); connect.CodeOf(err) != connect.CodeFailedPrecondition ||
		!errors.Is(err, errEventStarted) || fieldOf(err) != "starts_at" {
		t.Errorf("moving the start of an event that has started: err = %v, want FailedPrecondition on starts_at", err)
	}
	if after := fixture.channelRow(fixture.channel.ID).Seq; after != before {
		t.Errorf("the channel's seq went from %d to %d over refused edits", before, after)
	}
	if revision := fixture.load(card.Id).GetEvent().GetScheduledEvent().Revision; revision != 0 {
		t.Errorf("revision = %d after refused edits, want 0", revision)
	}
	running, err := fixture.updateEvent(fixture.cat, edit(func(req *chatv1.UpdateEventRequest) {
		req.Title, req.EndsAt = "Film night", timestamppb.New(time.Now().Add(2*time.Hour))
	}))
	if err != nil {
		t.Fatalf("retitling and extending an event that has started: %v", err)
	}
	if event := running.GetEvent().GetScheduledEvent(); event.Title != "Film night" || event.EndsAt == nil {
		t.Errorf("the running event = %v, want the new title and end", event)
	}

	// Over, then cancelled.
	fixture.setEvent(card.Id, "starts_at = $2, ends_at = $3", time.Now().Add(-3*time.Hour), time.Now().Add(-time.Hour))
	if _, err := fixture.updateEvent(fixture.cat, edit(retitle)); connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, errEventOver) {
		t.Errorf("editing an event that is over: err = %v, want the over refusal", err)
	}
	upcoming := fixture.event(fixture.cat, &chatv1.CreateEventRequest{})
	fixture.setEvent(upcoming.Id, "cancelled_at = now()")
	req := editOf(fixture.load(upcoming.Id))
	req.Title = "Film night"
	if _, err := fixture.updateEvent(fixture.cat, req); connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, errEventCancelled) {
		t.Errorf("editing a cancelled event: err = %v, want the cancelled refusal", err)
	}
}

// A creator taken out of the channel edits nothing: authorship is not
// access.
func TestUpdateEventNeedsAccess(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.privateRoom(fixture.ada, fixture.cat)
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{})
	if err := fixture.removePerson(fixture.ada, fixture.cat); err != nil {
		t.Fatal(err)
	}
	req := editOf(fixture.load(card.Id))
	req.Title = "Film night"
	if _, err := fixture.updateEvent(fixture.cat, req); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("a removed creator editing: err = %v, want NotFound", err)
	}
}
