package chat

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// Listing a space's events (docs/architecture/messaging.md → Events).

// upcoming is the titles ListEvents answers reader with, in its order.
func (f *systemRows) upcoming(reader context.Context) []string {
	f.t.Helper()
	listed, err := f.svc.ListEvents(reader, connect.NewRequest(&chatv1.ListEventsRequest{SpaceId: f.spaceID}))
	if err != nil {
		f.t.Fatal(err)
	}
	titles := make([]string, len(listed.Msg.Messages))
	for index, card := range listed.Msg.Messages {
		titles[index] = card.Content
	}
	return titles
}

// ListEvents answers with the cards of the space's events that have not
// ended and are not cancelled, earliest start first whatever order they
// were made in, from the channels the caller can read.
func TestListEvents(t *testing.T) {
	fixture := newSystemRows(t)
	now := time.Now()
	at := func(ahead time.Duration) *timestamppb.Timestamp { return timestamppb.New(now.Add(ahead)) }
	garden := fixture.textChannel("garden")
	private := fixture.privateChannel("planning", authctx.UserID(fixture.bea))

	later := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Later", StartsAt: at(72 * time.Hour)})
	fixture.event(fixture.bea, &chatv1.CreateEventRequest{Title: "Soon", StartsAt: at(3 * time.Hour), ChannelId: garden})
	happening := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Happening", StartsAt: at(time.Hour)})
	fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Private", StartsAt: at(5 * time.Hour), ChannelId: private})
	ended := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Ended", StartsAt: at(time.Hour)})
	long := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Long", StartsAt: at(time.Hour)})
	cancelled := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Cancelled", StartsAt: at(2 * time.Hour)})
	deleted := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Deleted", StartsAt: at(2 * time.Hour)})

	fixture.setEvent(happening.Id, `starts_at = now() - interval '30 minutes'`)
	fixture.setEvent(ended.Id, `starts_at = now() - interval '2 hours'`)
	fixture.setEvent(long.Id, `starts_at = now() - interval '2 hours', ends_at = now() + interval '10 minutes'`)
	fixture.setEvent(cancelled.Id, `cancelled_at = now()`)
	if err := fixture.remove(fixture.ada, deleted.Id); err != nil {
		t.Fatal(err)
	}

	if got, want := fixture.upcoming(fixture.bea), []string{"Long", "Happening", "Soon", "Private", "Later"}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("someone in the private channel is listed %v, want %v", got, want)
	}
	if got, want := fixture.upcoming(fixture.cat), []string{"Long", "Happening", "Soon", "Later"}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("someone outside the private channel is listed %v, want %v", got, want)
	}

	// Each is the card as the channel lists it, answers and all.
	if _, err := fixture.respond(fixture.cat, later.Id, notGoing); err != nil {
		t.Fatal(err)
	}
	listed, err := fixture.svc.ListEvents(fixture.cat, connect.NewRequest(&chatv1.ListEventsRequest{SpaceId: fixture.spaceID}))
	if err != nil {
		t.Fatal(err)
	}
	last := listed.Msg.Messages[len(listed.Msg.Messages)-1]
	if !proto.Equal(last, fixture.load(later.Id)) || answers(last) != "going:ada cant:cat" {
		t.Errorf("the listed card = %v, want it as a fresh read has it", last)
	}

	// Another space's events are its own, and only a member may ask.
	elsewhere, err := fixture.svc.CreateSpace(fixture.cat, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Garage"}))
	if err != nil {
		t.Fatal(err)
	}
	fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Elsewhere", ChannelId: elsewhere.Msg.DefaultChannel.Id})
	if got := fixture.upcoming(fixture.cat); len(got) != 4 {
		t.Errorf("after an event in another space: %v, want the same four", got)
	}
	for name, request := range map[string]*chatv1.ListEventsRequest{
		"a space the caller is not in": {SpaceId: elsewhere.Msg.Space.Id},
	} {
		if _, err := fixture.svc.ListEvents(fixture.bea, connect.NewRequest(request)); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s: err = %v, want PermissionDenied", name, err)
		}
	}
	if _, err := fixture.svc.ListEvents(fixture.bea, connect.NewRequest(&chatv1.ListEventsRequest{})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("no space: err = %v, want InvalidArgument", err)
	}
}
