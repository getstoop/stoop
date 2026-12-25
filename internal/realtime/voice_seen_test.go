package realtime_test

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/events"
)

// fullReport is a voice report with everything on: muted, deafened,
// camera and screen.
func fullReport(channelID string) *realtimev1.ClientEvent {
	return &realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_VoiceState{
		VoiceState: &realtimev1.VoiceState{ChannelId: channelID, Muted: true, Deafened: true, Camera: true, ScreenSharing: true},
	}}
}

// inCall is user in channelID of s1 as they are seen: with everything
// fullReport turns on, or with nothing said about it.
func inCall(user, channelID string, full bool) *realtimev1.VoiceParticipant {
	return &realtimev1.VoiceParticipant{
		SpaceId: "s1", ChannelId: channelID, UserId: user,
		Muted: full, Deafened: full, Camera: full, ScreenSharing: full,
	}
}

// expectVoice reads the connection's next voice event, which must be this
// one.
func (c *client) expectVoice(why string, want *realtimev1.VoiceParticipant, joined bool) {
	c.t.Helper()
	event := c.waitFor(func(event *realtimev1.ServerEvent) bool { return event.GetVoiceStateChanged() != nil })
	change := event.GetVoiceStateChanged()
	if !proto.Equal(change.GetParticipant(), want) || change.GetJoined() != joined {
		c.t.Fatalf("%s: got %v, want %v (joined %v)", why, change, want, joined)
	}
}

// expectNoVoice fails if a voice event comes within a moment.
func (c *client) expectNoVoice(why string) {
	c.t.Helper()
	deadline := time.Now().Add(300 * time.Millisecond)
	for {
		event := c.next(time.Until(deadline))
		if event == nil {
			return
		}
		if change := event.GetVoiceStateChanged(); change != nil {
			c.t.Fatalf("%s: got %v", why, change)
		}
	}
}

// connectSeeing connects user and checks who their Ready says is in voice.
func connectSeeing(t *testing.T, srv *httptest.Server, user string, want ...*realtimev1.VoiceParticipant) *client {
	t.Helper()
	connection := dial(t, srv, user)
	ready := connection.next(time.Second).GetReady()
	if ready == nil || len(ready.VoiceParticipants) != len(want) {
		t.Fatalf("%s's ready = %v, want voice %v", user, ready, want)
	}
	for _, wanted := range want {
		found := false
		for _, participant := range ready.VoiceParticipants {
			found = found || proto.Equal(participant, wanted)
		}
		if !found {
			t.Errorf("%s's ready voice = %v, want %v in it", user, ready.VoiceParticipants, wanted)
		}
	}
	return connection
}

// How someone is in a call is told to the people in it with them, and to
// themself on every connection; anyone else is told only that they are in
// it. Joining, moving and leaving send the others there again, to match.
func TestOnlyPeopleInTheCallSeeHowOthersAreInIt(t *testing.T) {
	_, bus, srv := newTestGateway(t, fakeMembers{
		"ada": {"s1"}, "bea": {"s1"}, "cal": {"s1"}, "dee": {},
	}, fakeVoiceChannels{"porch": "s1", "attic": "s1"})
	ada, bea, cal := connectSeeing(t, srv, "ada"), connectSeeing(t, srv, "bea"), connectSeeing(t, srv, "cal")

	ada.send(fullReport("porch"))
	ada.expectVoice("ada's own join", inCall("ada", "porch", true), true)
	bea.expectVoice("outside the call", inCall("ada", "porch", false), true)
	cal.expectVoice("outside the call", inCall("ada", "porch", false), true)

	// The snapshot at connect: an outsider's, and ada's own second tab's.
	beaTab := connectSeeing(t, srv, "bea", inCall("ada", "porch", false))
	adaTab := connectSeeing(t, srv, "ada", inCall("ada", "porch", true))

	// The snapshot on joining the space.
	dee := connectSeeing(t, srv, "dee")
	bus.Publish(events.UserTopic("dee"), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_SpaceJoined{SpaceJoined: &realtimev1.SpaceJoined{Space: &chatv1.Space{Id: "s1"}}},
	}))
	dee.expectVoice("new in the space", inCall("ada", "porch", false), true)

	// bea joins: each of her connections is sent ada in full.
	bea.send(fullReport("porch"))
	for _, connection := range []*client{bea, beaTab} {
		connection.expectVoice("bea's own join", inCall("bea", "porch", true), true)
		connection.expectVoice("who bea joined", inCall("ada", "porch", true), true)
	}
	for _, connection := range []*client{ada, adaTab} {
		connection.expectVoice("in the call with bea", inCall("bea", "porch", true), true)
	}
	cal.expectVoice("outside the call", inCall("bea", "porch", false), true)
	connectSeeing(t, srv, "bea", inCall("ada", "porch", true), inCall("bea", "porch", true))

	// A toggle goes to the call in full and sends nobody again.
	bea.send(voiceEvent("porch", true))
	muted := inCall("bea", "porch", false)
	muted.Muted = true
	bea.expectVoice("bea's own toggle", muted, true)
	bea.expectNoVoice("a toggle sent the call again")
	ada.expectVoice("in the call with bea", muted, true)
	cal.expectVoice("outside the call", inCall("bea", "porch", false), true)

	// bea moves to a call cal is in: ada's state goes off, cal's comes on.
	cal.send(fullReport("attic"))
	bea.expectVoice("another call", inCall("cal", "attic", false), true)
	ada.expectVoice("another call", inCall("cal", "attic", false), true)
	cal.expectVoice("cal's own join", inCall("cal", "attic", true), true)
	bea.send(fullReport("attic"))
	left := bea.waitFor(func(event *realtimev1.ServerEvent) bool { return event.GetVoiceStateChanged() != nil }).GetVoiceStateChanged()
	if left.GetJoined() || left.GetParticipant().GetUserId() != "bea" || left.GetParticipant().GetChannelId() != "porch" {
		t.Fatalf("bea's move began with %v, want bea leaving the porch", left)
	}
	bea.expectVoice("the call bea left", inCall("ada", "porch", false), true)
	bea.expectVoice("bea's own join", inCall("bea", "attic", true), true)
	bea.expectVoice("who bea joined", inCall("cal", "attic", true), true)

	// Hanging up switches the state of the others off again.
	bea.send(voiceEvent("", false))
	bea.expectVoice("bea's own leave", inCall("bea", "attic", true), false)
	bea.expectVoice("the call bea left", inCall("cal", "attic", false), true)
	// bea's other tab hears the same, and must have before anyone moves again:
	// a connection that is behind is sent the call as it is by then, so cal
	// would show on the porch ahead of the events that lead there.
	beaTab.waitFor(func(event *realtimev1.ServerEvent) bool {
		change := event.GetVoiceStateChanged()
		return change != nil && !change.Joined && proto.Equal(change.Participant, inCall("bea", "attic", true))
	})
	beaTab.expectVoice("the call bea left", inCall("cal", "attic", false), true)

	// So does the connection that was in the call closing, for the
	// person's other connections.
	_ = ada.conn.Close(websocket.StatusNormalClosure, "")
	cal.waitFor(func(event *realtimev1.ServerEvent) bool {
		change := event.GetVoiceStateChanged()
		return change.GetParticipant().GetUserId() == "ada" && !change.GetJoined()
	})
	cal.send(fullReport("porch"))
	bea.send(fullReport("porch"))
	beaTab.waitFor(func(event *realtimev1.ServerEvent) bool {
		return proto.Equal(event.GetVoiceStateChanged().GetParticipant(), inCall("cal", "porch", true))
	})
	_ = bea.conn.Close(websocket.StatusNormalClosure, "")
	beaTab.waitFor(func(event *realtimev1.ServerEvent) bool {
		change := event.GetVoiceStateChanged()
		return change != nil && change.Participant.UserId == "bea" && !change.Joined
	})
	beaTab.expectVoice("the call bea's other connection left", inCall("cal", "porch", false), true)
}

// A private channel's people see each other by the same rule, and someone
// taken out of it is not sent the call they were in again.
func TestPrivateCallStateStaysWithItsPeople(t *testing.T) {
	channels := &privateVoiceChannels{people: []string{"ada", "bea"}}
	_, bus, srv := newTestGateway(t, fakeMembers{"ada": {"s1"}, "bea": {"s1"}, "cal": {"s1"}}, channels)
	ada, bea, cal := connectSeeing(t, srv, "ada"), connectSeeing(t, srv, "bea"), connectSeeing(t, srv, "cal")

	ada.send(fullReport("den"))
	bea.expectVoice("in the channel, not the call", inCall("ada", "den", false), true)

	// Added to the channel: who is in its call follows, and no more.
	channels.set("ada", "bea", "cal")
	bus.Publish(events.UserTopic("cal"), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ChannelCreated{
			ChannelCreated: &chatv1.Channel{Id: "den", SpaceId: "s1", Private: true, Kind: chatv1.ChannelKind_CHANNEL_KIND_VOICE},
		},
	}))
	cal.expectVoice("new in the channel", inCall("ada", "den", false), true)

	bea.send(fullReport("den"))
	bea.expectVoice("bea's own join", inCall("bea", "den", true), true)
	bea.expectVoice("who bea joined", inCall("ada", "den", true), true)
	bea.send(voiceEvent("", false))
	bea.expectVoice("bea's own leave", inCall("bea", "den", true), false)
	bea.expectVoice("the call bea left", inCall("ada", "den", false), true)

	bea.send(fullReport("den"))
	bea.expectVoice("bea's own join", inCall("bea", "den", true), true)
	bea.expectVoice("who bea joined", inCall("ada", "den", true), true)
	channels.set("ada", "cal")
	bus.Publish(events.UserTopic("bea"), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ChannelDeleted{
			ChannelDeleted: &realtimev1.ChannelDeleted{SpaceId: "s1", ChannelId: "den"},
		},
	}))
	bea.expectVoice("bea's own leave", inCall("bea", "den", true), false)
	bea.expectNoVoice("taken out of the channel")
}
