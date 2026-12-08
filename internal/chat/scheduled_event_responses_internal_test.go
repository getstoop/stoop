package chat

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// Answering an event (docs/architecture/messaging.md → Events).

const (
	going    = chatv1.EventResponse_EVENT_RESPONSE_GOING
	notGoing = chatv1.EventResponse_EVENT_RESPONSE_NOT_GOING
	noAnswer = chatv1.EventResponse_EVENT_RESPONSE_UNSPECIFIED
)

// respond is person setting their answer to an event.
func (f *systemRows) respond(person context.Context, cardID string, response chatv1.EventResponse) (*chatv1.Message, error) {
	res, err := f.svc.SetEventResponse(person, connect.NewRequest(&chatv1.SetEventResponseRequest{MessageId: cardID, Response: response}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Message, nil
}

// An answer is set, changed and taken back. Each change is one new seq
// and one message_updated carrying the card as a fresh read has it; one
// that changes nothing takes no seq and publishes nothing.
func TestEventResponses(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.event(fixture.ada, &chatv1.CreateEventRequest{})
	for _, reader := range []context.Context{fixture.bea, fixture.cat} {
		fixture.markRead(reader, fixture.channel.ID)
	}
	space := fixture.subscribeSpace()
	steps := []struct {
		name     string
		person   context.Context
		response chatv1.EventResponse
		want     string
		changes  bool
	}{
		{"a first answer", fixture.bea, going, "going:ada,bea cant:", true},
		{"the same answer again", fixture.bea, going, "going:ada,bea cant:", false},
		{"someone who can't", fixture.cat, notGoing, "going:ada,bea cant:cat", true},
		{"a change of mind", fixture.bea, notGoing, "going:ada cant:cat,bea", true},
		{"taken back", fixture.cat, noAnswer, "going:ada cant:bea", true},
		{"taken back again", fixture.cat, noAnswer, "going:ada cant:bea", false},
		{"the creator clears theirs", fixture.ada, noAnswer, "going: cant:bea", true},
		{"back to going, after those who stayed", fixture.bea, going, "going:bea cant:", true},
	}
	for _, step := range steps {
		before := fixture.channelRow(fixture.channel.ID).Seq
		answered, err := fixture.respond(step.person, card.Id, step.response)
		if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		if got := answers(answered); got != step.want {
			t.Errorf("%s: answered %q, want %q", step.name, got, step.want)
		}
		if loaded := fixture.load(card.Id); !proto.Equal(loaded, answered) {
			t.Errorf("%s: a fresh read = %v, want %v", step.name, loaded, answered)
		}
		heard := rowsSoFar(space)
		after := fixture.channelRow(fixture.channel.ID).Seq
		if !step.changes {
			if after != before || len(heard) != 0 {
				t.Errorf("%s: the channel's seq went %d to %d and %v was published, want nothing", step.name, before, after, heard)
			}
			continue
		}
		if answered.Seq != before+1 || after != before+1 {
			t.Errorf("%s: the card's seq = %d, want the channel's next after %d", step.name, answered.Seq, before)
		}
		if len(heard) != 1 || heard[0].kind != "message_updated" || !proto.Equal(heard[0].message, answered) {
			t.Errorf("%s: published %v, want the card once as answered", step.name, heard)
		}
	}
	// An answer marks nothing unread and alerts nobody.
	if state := fixture.state(fixture.cat); state.unread != 0 || state.lastMessageID != card.Id {
		t.Errorf("after the answers: %+v, want nothing unread and the card still last", state)
	}
	if items := fixture.activity(fixture.ada); len(items) != 0 {
		t.Errorf("an answer alerted the creator: %v", items)
	}
}

// What SetEventResponse refuses. An announcement channel's members answer.
func TestEventResponseRefusals(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.event(fixture.ada, &chatv1.CreateEventRequest{})
	plain := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "hello"})
	poll := fixture.poll(fixture.ada, &chatv1.CreatePollRequest{Question: "Friday?", Options: yesNo})
	outsider := fixture.stranger("dee")

	if _, err := fixture.respond(fixture.bea, card.Id, chatv1.EventResponse(7)); connect.CodeOf(err) != connect.CodeInvalidArgument || fieldOf(err) != "response" {
		t.Errorf("an answer that is none of the three: err = %v", err)
	}
	if _, err := fixture.respond(fixture.bea, "00000000-0000-7000-8000-000000000009", going); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("an id that names nothing: err = %v, want NotFound", err)
	}
	if _, err := fixture.respond(outsider, card.Id, going); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("someone outside the space: err = %v, want PermissionDenied", err)
	}
	for name, id := range map[string]string{"a message": plain.Id, "a poll": poll.Id} {
		if _, err := fixture.respond(fixture.bea, id, going); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Errorf("answering %s: err = %v, want FailedPrecondition", name, err)
		}
	}

	admins := chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_ADMINS
	if err := fixture.update(fixture.ada, &chatv1.UpdateChannelRequest{PostPolicy: &admins}); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.respond(fixture.bea, card.Id, going); err != nil {
		t.Errorf("a member answering in an announcement channel: %v", err)
	}

	// Happening now still takes answers; over does not.
	fixture.setEvent(card.Id, `starts_at = now() - interval '59 minutes'`)
	if _, err := fixture.respond(fixture.cat, card.Id, going); err != nil {
		t.Errorf("answering an event that is happening: %v", err)
	}
	before := fixture.channelRow(fixture.channel.ID).Seq
	fixture.setEvent(card.Id, `starts_at = now() - interval '61 minutes'`)
	if _, err := fixture.respond(fixture.cat, card.Id, notGoing); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("answering an event an hour past its start: err = %v, want FailedPrecondition", err)
	}
	fixture.setEvent(card.Id, `ends_at = now() + interval '1 hour'`)
	if _, err := fixture.respond(fixture.cat, card.Id, notGoing); err != nil {
		t.Errorf("answering an event before its own end: %v", err)
	}
	fixture.setEvent(card.Id, `cancelled_at = now(), cancelled_by = $2`, authctx.UserID(fixture.ada))
	if _, err := fixture.respond(fixture.cat, card.Id, going); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("answering a cancelled event: err = %v, want FailedPrecondition", err)
	}
	// One answer landed since; the two refusals spent no seq.
	if after := fixture.channelRow(fixture.channel.ID).Seq; after != before+1 {
		t.Errorf("the channel's seq went %d to %d, want one step for the one answer", before, after)
	}
	cancelled := fixture.load(card.Id).GetEvent().GetScheduledEvent()
	if cancelled.CancelledAt == nil || cancelled.GetCancelledBy().GetUsername() != "ada" {
		t.Errorf("a cancelled card = %v, want when and by whom", cancelled)
	}
}

// Answers are read through who may read the channel now: someone taken
// out of a private channel is no longer listed, their row stays, and it
// is back when they are.
func TestEventResponsesFollowChannelReaders(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.privateRoom(fixture.ada, fixture.bea, fixture.cat)
	card := fixture.event(fixture.ada, &chatv1.CreateEventRequest{})
	for person, response := range map[context.Context]chatv1.EventResponse{fixture.bea: going, fixture.cat: notGoing} {
		if _, err := fixture.respond(person, card.Id, response); err != nil {
			t.Fatal(err)
		}
	}
	if got := answers(fixture.load(card.Id)); got != "going:ada,bea cant:cat" {
		t.Fatalf("answers = %q", got)
	}
	// A private channel's card goes to its people, not the space.
	space, toBea := fixture.subscribeSpace(), fixture.subscribeUser(fixture.bea)
	if _, err := fixture.respond(fixture.cat, card.Id, going); err != nil {
		t.Fatal(err)
	}
	if heard := rowsSoFar(space); len(heard) != 0 {
		t.Errorf("a private channel's answer reached the space: %v", heard)
	}
	if heard := rowsSoFar(toBea); len(heard) != 1 || heard[0].kind != "message_updated" {
		t.Errorf("a member of the channel heard %v, want the card once", heard)
	}

	if err := fixture.removePerson(fixture.ada, fixture.bea); err != nil {
		t.Fatal(err)
	}
	if got := answers(fixture.load(card.Id)); got != "going:ada,cat cant:" {
		t.Errorf("after bea was removed: %q, want her answer hidden", got)
	}
	if _, responses := fixture.eventRows(card.Id); responses != 3 {
		t.Errorf("%d answers stored after a removal, want all three kept", responses)
	}
	if _, err := fixture.respond(fixture.bea, card.Id, notGoing); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("answering from outside the channel: err = %v, want NotFound", err)
	}
	if err := fixture.addPeople(fixture.ada, fixture.bea); err != nil {
		t.Fatal(err)
	}
	if got := answers(fixture.load(card.Id)); got != "going:ada,bea,cat cant:" {
		t.Errorf("after bea came back: %q, want her old answer in its place", got)
	}
}
