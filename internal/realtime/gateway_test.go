package realtime_test

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/realtime"
)

// Bearer token == user id, as a session, unless the token is listed here
// with an identity of its own. Memberships are fixed per user.
type fakeVerifier map[string]authctx.Identity

func (f fakeVerifier) VerifyRequest(_ context.Context, h http.Header) (authctx.Identity, error) {
	token := strings.TrimPrefix(h.Get("Authorization"), "Bearer ")
	if id, ok := f[token]; ok {
		return id, nil
	}
	return authctx.Identity{UserID: token, Credential: authctx.Credential{ID: "session:" + token, Kind: authctx.CredentialSession}}, nil
}

type fakeMembers map[string][]string

func (m fakeMembers) ListSpaceIDs(_ context.Context, userID string) ([]string, error) {
	return m[userID], nil
}

// voice channel id → space id; anything else is unknown or text.
type fakeVoiceChannels map[string]string

func (c fakeVoiceChannels) VoiceChannelSpace(_ context.Context, channelID string) (string, bool, error) {
	return c[channelID], false, nil
}

func (fakeVoiceChannels) ChannelPeople(context.Context, string) ([]string, bool, error) {
	return nil, false, nil
}

// countingChannels is fakeVoiceChannels that counts its lookups; no
// channel is a direct message.
type countingChannels struct {
	voice        fakeVoiceChannels
	voiceLookups atomic.Int64
	dmLookups    atomic.Int64
}

func (channels *countingChannels) VoiceChannelSpace(ctx context.Context, channelID string) (string, bool, error) {
	channels.voiceLookups.Add(1)
	return channels.voice.VoiceChannelSpace(ctx, channelID)
}

func (channels *countingChannels) ChannelPeople(context.Context, string) ([]string, bool, error) {
	channels.dmLookups.Add(1)
	return nil, false, nil
}

// newTestGateway serves a gateway on a fresh bus for the test's duration;
// configure runs before the server starts.
func newTestGateway(t *testing.T, members fakeMembers, channels realtime.ChannelLookup, configure ...func(*realtime.Gateway)) (*realtime.Gateway, *events.InProcBus, *httptest.Server) {
	t.Helper()
	bus := events.NewInProcBus()
	gateway := realtime.NewGateway(bus, fakeVerifier{}, members, channels, []string{"*"}, slog.Default())
	// Offline at once, as these tests expect; TestPresenceGrace sets its own.
	gateway.SetPresenceGrace(0)
	for _, apply := range configure {
		apply(gateway)
	}
	server := httptest.NewServer(gateway)
	t.Cleanup(server.Close)
	return gateway, bus, server
}

// client reads frames on a goroutine into a channel so that waiting with
// a timeout never cancels a Read (which would close the socket).
type client struct {
	conn   *websocket.Conn
	t      *testing.T
	events chan *realtimev1.ServerEvent
	// closeCode is how the server closed the socket, once events closes.
	closeCode websocket.StatusCode
}

func dial(t *testing.T, srv *httptest.Server, user string) *client {
	t.Helper()
	c, res, err := tryDial(srv, user)
	if err != nil {
		t.Fatalf("dial as %s: %v (%v)", user, err, res)
	}
	c.t = t
	return c
}

func tryDial(srv *httptest.Server, user string) (*client, *http.Response, error) {
	return tryDialPath(srv, user, "/ws")
}

// dialMobile connects as a mobile app does.
func dialMobile(t *testing.T, srv *httptest.Server, user string) *client {
	t.Helper()
	phone, res, err := tryDialPath(srv, user, "/ws?client=mobile")
	if err != nil {
		t.Fatalf("dial as %s on mobile: %v (%v)", user, err, res)
	}
	phone.t = t
	return phone
}

func tryDialPath(srv *httptest.Server, user, path string) (*client, *http.Response, error) {
	h := http.Header{"Authorization": {"Bearer " + user}}
	conn, res, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(srv.URL, "http")+path, &websocket.DialOptions{HTTPHeader: h})
	if err != nil {
		return nil, res, err
	}
	c := &client{conn: conn, events: make(chan *realtimev1.ServerEvent, 64)}
	go func() {
		defer close(c.events)
		for {
			_, data, err := conn.Read(context.Background())
			if err != nil {
				c.closeCode = websocket.CloseStatus(err)
				return
			}
			ev := &realtimev1.ServerEvent{}
			// A Ping event says only that the socket is alive, as it
			// does to a real client; ping_internal_test.go reads them.
			if err := proto.Unmarshal(data, ev); err == nil && ev.GetPing() == nil {
				c.events <- ev
			}
		}
	}()
	return c, res, nil
}

// next returns the next event or nil after timeout.
func (c *client) next(timeout time.Duration) *realtimev1.ServerEvent {
	select {
	case ev := <-c.events:
		return ev
	case <-time.After(timeout):
		return nil
	}
}

// waitFor drains events until pred matches or two seconds pass.
func (c *client) waitFor(pred func(*realtimev1.ServerEvent) bool) *realtimev1.ServerEvent {
	deadline := time.After(2 * time.Second)
	for {
		select {
		case ev, ok := <-c.events:
			if !ok {
				return nil
			}
			if pred(ev) {
				return ev
			}
		case <-deadline:
			return nil
		}
	}
}

func (c *client) send(ev *realtimev1.ClientEvent) {
	data, _ := proto.Marshal(ev)
	if err := c.conn.Write(context.Background(), websocket.MessageBinary, data); err != nil {
		c.t.Fatal(err)
	}
}

// closed drains events until the socket closes or timeout passes.
func (c *client) closed(timeout time.Duration) bool {
	deadline := time.After(timeout)
	for {
		select {
		case _, ok := <-c.events:
			if !ok {
				return true
			}
		case <-deadline:
			return false
		}
	}
}

func TestPresenceAndTyping(t *testing.T) {
	gw, _, srv := newTestGateway(t, fakeMembers{
		"alice": {"s1"}, "bob": {"s1", "s2"}, "carol": {"s2"},
	}, fakeVoiceChannels{})

	alice := dial(t, srv, "alice")
	ready := alice.next(time.Second).GetReady()
	if ready == nil || len(ready.Presences) != 1 || ready.Presences[0].UserId != "alice" {
		t.Fatalf("alice ready = %+v", ready)
	}

	// bob connects: alice (shares s1) hears he's online; his Ready lists both.
	bob := dial(t, srv, "bob")
	bready := bob.next(time.Second).GetReady()
	if bready == nil || len(bready.Presences) != 2 {
		t.Fatalf("bob ready = %+v", bready)
	}
	if ev := alice.waitFor(func(e *realtimev1.ServerEvent) bool {
		p := e.GetPresenceChanged()
		return p != nil && p.UserId == "bob" && p.Online
	}); ev == nil {
		t.Fatal("alice never heard bob come online")
	}

	// carol only shares s2 with bob: alice must not hear about her.
	carol := dial(t, srv, "carol")
	cready := carol.next(time.Second).GetReady()
	if cready == nil || len(cready.Presences) != 2 { // bob + carol
		t.Fatalf("carol ready = %+v", cready)
	}
	if ev := alice.next(300 * time.Millisecond); ev != nil {
		t.Fatalf("alice received an unrelated event: %v", ev)
	}

	// @here port: who's online among a set.
	online, _ := gw.OnlineUserIDs(context.Background(), []string{"alice", "bob", "carol", "dave"})
	if len(online) != 3 {
		t.Errorf("OnlineUserIDs = %v", online)
	}

	// Typing: bob types in s1 → alice sees it; a second one within the
	// interval is dropped; typing in a space he isn't subscribed to is ignored.
	bob.send(&realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_Typing{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "c1"}}})
	if ev := alice.waitFor(func(e *realtimev1.ServerEvent) bool { return e.GetUserTyping() != nil }); ev == nil || ev.GetUserTyping().UserId != "bob" {
		t.Fatal("alice never saw bob typing")
	}
	bob.send(&realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_Typing{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "c1"}}})
	bob.send(&realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_Typing{Typing: &realtimev1.Typing{SpaceId: "s9", ChannelId: "c9"}}})
	if ev := alice.next(300 * time.Millisecond); ev != nil {
		t.Fatalf("rate limit / subscription check failed: %v", ev)
	}

	// bob has two connections; closing one keeps him online, closing both
	// announces offline exactly once.
	bob2 := dial(t, srv, "bob")
	bob2.next(time.Second)
	_ = bob2.conn.Close(websocket.StatusNormalClosure, "")
	if ev := alice.next(300 * time.Millisecond); ev != nil && ev.GetPresenceChanged() != nil {
		t.Fatalf("offline announced while bob still had a connection: %v", ev)
	}
	_ = bob.conn.Close(websocket.StatusNormalClosure, "")
	if ev := alice.waitFor(func(e *realtimev1.ServerEvent) bool {
		p := e.GetPresenceChanged()
		return p != nil && p.UserId == "bob" && !p.Online
	}); ev == nil {
		t.Fatal("alice never heard bob go offline")
	}
	_ = alice.conn.Close(websocket.StatusNormalClosure, "")
	_ = carol.conn.Close(websocket.StatusNormalClosure, "")
}

// Joining a space mid-connection: Ready never covered it, so the joiner
// is told who is online and in voice there.
func TestJoinWhileConnected(t *testing.T) {
	_, bus, srv := newTestGateway(t, fakeMembers{
		"alice": {"s1"}, "carol": {"s1"}, "bob": {},
	}, fakeVoiceChannels{"v1": "s1"})

	alice := dial(t, srv, "alice")
	alice.next(time.Second)
	carol := dial(t, srv, "carol")
	carol.next(time.Second)
	carol.send(voiceEvent("v1", false))
	alice.waitFor(func(e *realtimev1.ServerEvent) bool { return e.GetVoiceStateChanged() != nil })

	bob := dial(t, srv, "bob")
	if ready := bob.next(time.Second).GetReady(); ready == nil || len(ready.Presences) != 0 {
		t.Fatalf("bob ready = %+v", ready)
	}

	// The chat module tells the joiner's connections on their user topic.
	bus.Publish("user:bob", events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_SpaceJoined{
			SpaceJoined: &realtimev1.SpaceJoined{Space: &chatv1.Space{Id: "s1"}},
		},
	}))

	// bob hears SpaceJoined first, then the space's presence and voice.
	if ev := bob.waitFor(func(e *realtimev1.ServerEvent) bool { return e.GetSpaceJoined() != nil }); ev == nil {
		t.Fatal("bob never received SpaceJoined")
	}
	online := map[string]bool{}
	var inVoice []string
	bob.waitFor(func(e *realtimev1.ServerEvent) bool {
		if p := e.GetPresenceChanged(); p != nil && p.Online {
			online[p.UserId] = true
		}
		if v := e.GetVoiceStateChanged(); v != nil && v.Joined {
			inVoice = append(inVoice, v.Participant.UserId)
		}
		return len(online) == 3 && len(inVoice) == 1
	})
	if !online["alice"] || !online["carol"] || !online["bob"] {
		t.Errorf("bob's view of who is online after joining = %v", online)
	}
	if len(inVoice) != 1 || inVoice[0] != "carol" {
		t.Errorf("bob's view of voice after joining = %v", inVoice)
	}

	// The room heard bob arrive, and only bob.
	if ev := alice.waitFor(func(e *realtimev1.ServerEvent) bool {
		p := e.GetPresenceChanged()
		return p != nil && p.UserId == "bob" && p.Online
	}); ev == nil {
		t.Fatal("alice never heard bob come online")
	}
	if ev := alice.next(300 * time.Millisecond); ev != nil {
		t.Fatalf("alice received an unrelated event: %v", ev)
	}

	// And hears him leave: the space was joined after this connection
	// opened, so "offline" has to go to what he was visible in, not to the
	// list the connection started with (STOOP-282).
	_ = bob.conn.Close(websocket.StatusNormalClosure, "")
	if ev := alice.waitFor(func(e *realtimev1.ServerEvent) bool {
		p := e.GetPresenceChanged()
		return p != nil && p.UserId == "bob" && !p.Online
	}); ev == nil {
		t.Fatal("alice never heard bob go offline from the space he joined while connected")
	}

	_ = alice.conn.Close(websocket.StatusNormalClosure, "")
	_ = carol.conn.Close(websocket.StatusNormalClosure, "")
	_ = bob.conn.Close(websocket.StatusNormalClosure, "")
}

func voiceEvent(channelID string, muted bool) *realtimev1.ClientEvent {
	return &realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_VoiceState{
		VoiceState: &realtimev1.VoiceState{ChannelId: channelID, Muted: muted},
	}}
}

func TestVoiceState(t *testing.T) {
	_, bus, srv := newTestGateway(t, fakeMembers{
		"alice": {"s1"}, "bob": {"s1", "s2"}, "carol": {"s2"},
	}, fakeVoiceChannels{"v1": "s1", "v1b": "s1", "v2": "s2"})

	voiceChange := func(user string, joined bool) func(*realtimev1.ServerEvent) bool {
		return func(e *realtimev1.ServerEvent) bool {
			v := e.GetVoiceStateChanged()
			return v != nil && v.Participant.UserId == user && v.Joined == joined
		}
	}

	alice := dial(t, srv, "alice")
	alice.next(time.Second)
	bob := dial(t, srv, "bob")
	bob.next(time.Second)
	alice.waitFor(func(e *realtimev1.ServerEvent) bool { return e.GetPresenceChanged() != nil })

	// bob joins v1: alice sees him arrive. How he is in the call is not
	// hers to see (voice_seen_test.go).
	bob.send(voiceEvent("v1", true))
	ev := alice.waitFor(voiceChange("bob", true))
	if ev == nil {
		t.Fatal("alice never saw bob join voice")
	}
	if participant := ev.GetVoiceStateChanged().Participant; participant.SpaceId != "s1" || participant.ChannelId != "v1" {
		t.Errorf("participant = %+v", participant)
	}

	// Late joiner's Ready carries the snapshot.
	alice2 := dial(t, srv, "alice")
	ready := alice2.next(time.Second).GetReady()
	if ready == nil || len(ready.VoiceParticipants) != 1 || ready.VoiceParticipants[0].UserId != "bob" {
		t.Fatalf("ready voice snapshot = %+v", ready)
	}
	_ = alice2.conn.Close(websocket.StatusNormalClosure, "")

	// Unmute is an upsert; a text/unknown channel and a channel in a space
	// bob isn't in are ignored.
	bob.send(voiceEvent("v1", false))
	if ev := alice.waitFor(voiceChange("bob", true)); ev == nil {
		t.Fatal("unmute not relayed")
	}
	bob.send(voiceEvent("text", false))
	if ev := alice.next(300 * time.Millisecond); ev != nil {
		t.Fatalf("unexpected event for a non-voice channel: %v", ev)
	}
	carol := dial(t, srv, "carol")
	carol.next(time.Second)
	carol.send(voiceEvent("v1", false))
	if ev := alice.next(300 * time.Millisecond); ev != nil {
		t.Fatalf("carol is not in s1 but was placed in v1: %v", ev)
	}

	// Moving channels announces leave then join.
	bob.send(voiceEvent("v1b", false))
	if ev := alice.waitFor(voiceChange("bob", false)); ev == nil || ev.GetVoiceStateChanged().Participant.ChannelId != "v1" {
		t.Fatalf("move: leave not announced: %v", ev)
	}
	if ev := alice.waitFor(voiceChange("bob", true)); ev == nil || ev.GetVoiceStateChanged().Participant.ChannelId != "v1b" {
		t.Fatalf("move: join not announced: %v", ev)
	}

	// Another of bob's connections closing must not drop his voice state;
	// deleting the channel does.
	bob2 := dial(t, srv, "bob")
	bob2.next(time.Second)
	_ = bob2.conn.Close(websocket.StatusNormalClosure, "")
	if ev := alice.next(300 * time.Millisecond); ev != nil && ev.GetVoiceStateChanged() != nil {
		t.Fatalf("voice dropped by a sibling connection: %v", ev)
	}
	bus.Publish("space:s1", events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ChannelDeleted{ChannelDeleted: &realtimev1.ChannelDeleted{SpaceId: "s1", ChannelId: "v1b"}},
	}))
	if ev := alice.waitFor(voiceChange("bob", false)); ev == nil {
		t.Fatal("channel deletion did not drop bob from voice")
	}

	// Explicit leave, then disconnect while in voice.
	bob.send(voiceEvent("v2", false))
	if ev := carol.waitFor(voiceChange("bob", true)); ev == nil {
		t.Fatal("carol never saw bob join v2")
	}
	bob.send(voiceEvent("", false))
	if ev := carol.waitFor(voiceChange("bob", false)); ev == nil {
		t.Fatal("explicit leave not relayed")
	}
	bob.send(voiceEvent("v2", false))
	carol.waitFor(voiceChange("bob", true))
	_ = bob.conn.Close(websocket.StatusNormalClosure, "")
	if ev := carol.waitFor(voiceChange("bob", false)); ev == nil {
		t.Fatal("disconnect did not drop bob from voice")
	}

	// Kicked from the space while in voice.
	carol.send(voiceEvent("v2", false))
	carol.waitFor(voiceChange("carol", true))
	bus.Publish("space:s2", events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MemberRemoved{MemberRemoved: &realtimev1.MemberRemoved{SpaceId: "s2", UserId: "carol", Kicked: true}},
	}))
	// The kick clears carol's voice entry on her own connection's goroutine
	// before that connection relays the event, so hearing it proves the
	// eviction ran; only then is a fresh Ready worth reading.
	if ev := carol.waitFor(func(ev *realtimev1.ServerEvent) bool {
		r := ev.GetMemberRemoved()
		return r != nil && r.UserId == "carol"
	}); ev == nil {
		t.Fatal("carol never heard she was kicked")
	}
	carol2 := dial(t, srv, "carol")
	if ready := carol2.next(time.Second).GetReady(); ready == nil || len(ready.VoiceParticipants) != 0 {
		t.Fatalf("carol still in voice after kick: %+v", ready)
	}
	_ = carol2.conn.Close(websocket.StatusNormalClosure, "")
	_ = carol.conn.Close(websocket.StatusNormalClosure, "")
	_ = alice.conn.Close(websocket.StatusNormalClosure, "")
}

// A socket given up for dead (a computer that slept) may close on the
// server only after its replacement reported the call again. That late
// close must not take the person out of voice: the new socket owns it.
func TestALateCloseLeavesVoiceTheNewSocketReported(t *testing.T) {
	_, _, srv := newTestGateway(t, fakeMembers{"alice": {"s1"}, "bob": {"s1"}}, fakeVoiceChannels{"v1": "s1"})
	bobInVoice := func(e *realtimev1.ServerEvent) bool {
		v := e.GetVoiceStateChanged()
		return v != nil && v.Participant.UserId == "bob" && v.Joined
	}

	alice := dial(t, srv, "alice")
	alice.next(time.Second)
	old := dial(t, srv, "bob")
	old.next(time.Second)
	old.send(voiceEvent("v1", false))
	if alice.waitFor(bobInVoice) == nil {
		t.Fatal("alice never saw bob join voice")
	}

	replacement := dial(t, srv, "bob")
	replacement.next(time.Second)
	replacement.send(voiceEvent("v1", false))
	if alice.waitFor(bobInVoice) == nil {
		t.Fatal("alice never heard the replacement's report")
	}
	_ = old.conn.Close(websocket.StatusNormalClosure, "")
	if !old.closed(time.Second) {
		t.Fatal("the old socket never closed")
	}
	if ev := alice.waitFor(func(e *realtimev1.ServerEvent) bool {
		v := e.GetVoiceStateChanged()
		return v != nil && v.Participant.UserId == "bob" && !v.Joined
	}); ev != nil {
		t.Fatalf("the old socket's close took bob out of voice: %v", ev)
	}
	alice2 := dial(t, srv, "alice")
	if ready := alice2.next(time.Second).GetReady(); ready == nil || len(ready.VoiceParticipants) != 1 || ready.VoiceParticipants[0].UserId != "bob" {
		t.Fatalf("ready voice snapshot after the late close = %+v", ready)
	}
}

// The do-not-disturb lookup as the auth module would answer it on connect.
type fakeDnd map[string]bool

func (f fakeDnd) DoNotDisturb(_ context.Context, userID string) (bool, *time.Time, error) {
	return f[userID], nil, nil
}

func dndIn(r *realtimev1.Ready, userID string) (dnd, listed bool) {
	for _, p := range r.GetPresences() {
		if p.UserId == userID {
			return p.Dnd, true
		}
	}
	return false, false
}

func TestDoNotDisturb(t *testing.T) {
	_, bus, srv := newTestGateway(t, fakeMembers{
		"alice": {"s1"}, "bob": {"s1"},
	}, fakeVoiceChannels{}, func(gateway *realtime.Gateway) { gateway.UseDoNotDisturb(fakeDnd{"alice": true}) })

	// Alice is already on do not disturb when she connects. It is read on
	// connect, so her own Ready and bob's both show it.
	alice := dial(t, srv, "alice")
	if dnd, listed := dndIn(alice.next(time.Second).GetReady(), "alice"); !listed || !dnd {
		t.Fatalf("alice's Ready: dnd %v (listed %v), want on", dnd, listed)
	}
	bob := dial(t, srv, "bob")
	if dnd, listed := dndIn(bob.next(time.Second).GetReady(), "alice"); !listed || !dnd {
		t.Fatalf("bob's Ready: alice dnd %v (listed %v), want on", dnd, listed)
	}

	changed := func(on bool, until *time.Time) {
		c := &realtimev1.DoNotDisturbChanged{UserId: "alice", Dnd: on}
		if until != nil {
			c.Until = timestamppb.New(*until)
		}
		bus.Publish("user:alice", events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_DoNotDisturbChanged{DoNotDisturbChanged: c},
		}))
	}
	heard := func(c *client, dnd bool) bool {
		return c.waitFor(func(ev *realtimev1.ServerEvent) bool {
			p := ev.GetPresenceChanged()
			return p != nil && p.UserId == "alice" && p.Online && p.Dnd == dnd
		}) != nil
	}

	// Turned off on another device: bob hears it live, and alice's own
	// client gets the change itself.
	changed(false, nil)
	if !heard(bob, false) {
		t.Fatal("bob never heard alice's do not disturb end")
	}
	if alice.waitFor(func(ev *realtimev1.ServerEvent) bool { return ev.GetDoNotDisturbChanged() != nil }) == nil {
		t.Error("alice's own client never got DoNotDisturbChanged")
	}

	// The same state again announces nothing.
	changed(false, nil)
	if ev := bob.next(300 * time.Millisecond); ev != nil && ev.GetPresenceChanged() != nil {
		t.Errorf("unchanged do not disturb was re-announced: %v", ev.Payload)
	}

	// On until a moment from now: announced, then ended by the gateway's
	// own timer with nothing else published.
	until := time.Now().Add(400 * time.Millisecond)
	changed(true, &until)
	if !heard(bob, true) {
		t.Fatal("bob never heard alice go on do not disturb")
	}
	if !heard(bob, false) {
		t.Fatal("do not disturb never ended at its end time")
	}
}

func TestVoiceVideoFlags(t *testing.T) {
	_, _, srv := newTestGateway(t, fakeMembers{
		"alice": {"s1"}, "bob": {"s1"},
	}, fakeVoiceChannels{"v1": "s1"})

	alice := dial(t, srv, "alice")
	alice.next(time.Second) // Ready
	bob := dial(t, srv, "bob")
	bob.next(time.Second)
	alice.next(time.Second)           // bob's presence
	bob.send(voiceEvent("v1", false)) // only the call sees flags
	alice.waitFor(func(ev *realtimev1.ServerEvent) bool { return ev.GetVoiceStateChanged() != nil })

	alice.send(&realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_VoiceState{
		VoiceState: &realtimev1.VoiceState{ChannelId: "v1", Camera: true, ScreenSharing: true},
	}})
	aliceInVoice := func(participant *realtimev1.VoiceParticipant) bool {
		return participant.GetUserId() == "alice"
	}
	ev := bob.waitFor(func(ev *realtimev1.ServerEvent) bool {
		return aliceInVoice(ev.GetVoiceStateChanged().GetParticipant())
	})
	if ev == nil {
		t.Fatal("bob never heard alice join voice")
	}
	p := ev.GetVoiceStateChanged().Participant
	if !p.Camera || !p.ScreenSharing {
		t.Errorf("flags not carried: %+v", p)
	}
	// The Ready snapshot of bob's next connection carries them too.
	carol := dial(t, srv, "bob")
	r := carol.next(time.Second).GetReady()
	inReady := slices.IndexFunc(r.GetVoiceParticipants(), aliceInVoice)
	if inReady < 0 || !r.VoiceParticipants[inReady].ScreenSharing {
		t.Errorf("Ready voice participants = %+v", r.GetVoiceParticipants())
	}
}

// throttledBound is the most client frames one connection may have acted
// on since start: the burst plus what refilled since.
func throttledBound(start time.Time) int64 {
	return int64(realtime.ClientFrameBurst + realtime.ClientFrameRate*time.Since(start).Seconds() + 1)
}

// flood sends frames as fast as it can, then closes the socket and waits
// for the watcher to hear the sender go offline, which the gateway only
// announces once it has read every frame before the close.
func flood(t *testing.T, sender, watcher *client, user string, frames int, frame func(int) *realtimev1.ClientEvent) {
	t.Helper()
	for index := 0; index < frames; index++ {
		sender.send(frame(index))
	}
	_ = sender.conn.Close(websocket.StatusNormalClosure, "")
	if watcher.waitFor(func(event *realtimev1.ServerEvent) bool {
		presence := event.GetPresenceChanged()
		return presence != nil && presence.UserId == user && !presence.Online
	}) == nil {
		t.Fatalf("never heard %s go offline after the flood", user)
	}
}

func TestTypingFloodIsThrottled(t *testing.T) {
	channels := &countingChannels{}
	_, _, srv := newTestGateway(t, fakeMembers{
		"casey": {"s1"}, "ada": {"s1"},
	}, channels)

	ada := dial(t, srv, "ada")
	ada.waitFor(presenceOf("ada"))
	start := time.Now()
	casey := dial(t, srv, "casey")
	ada.waitFor(presenceOf("casey"))

	// A new channel id every frame and no space: each one the gateway acts
	// on is a direct-message lookup.
	const frames = 300
	flood(t, casey, ada, "casey", frames, func(index int) *realtimev1.ClientEvent {
		return &realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_Typing{Typing: &realtimev1.Typing{ChannelId: "dm" + strconv.Itoa(index)}}}
	})
	if got, bound := channels.dmLookups.Load(), throttledBound(start); got > bound {
		t.Fatalf("%d typing frames made %d lookups, want at most %d", frames, got, bound)
	}
	_ = ada.conn.Close(websocket.StatusNormalClosure, "")
}

func TestVoiceStateFloodIsThrottled(t *testing.T) {
	channels := &countingChannels{voice: fakeVoiceChannels{"v1": "s1"}}
	_, _, srv := newTestGateway(t, fakeMembers{
		"casey": {"s1"}, "ada": {"s1"},
	}, channels)

	ada := dial(t, srv, "ada")
	ada.waitFor(presenceOf("ada"))
	start := time.Now()
	casey := dial(t, srv, "casey")
	ada.waitFor(presenceOf("casey"))

	const frames = 300
	var heard atomic.Int64
	done := make(chan struct{})
	go func() {
		defer close(done)
		ada.waitFor(func(event *realtimev1.ServerEvent) bool {
			if event.GetVoiceStateChanged() != nil {
				heard.Add(1)
			}
			presence := event.GetPresenceChanged()
			return presence != nil && presence.UserId == "casey" && !presence.Online
		})
	}()
	for index := 0; index < frames; index++ {
		casey.send(voiceEvent("v1", index%2 == 0))
	}
	_ = casey.conn.Close(websocket.StatusNormalClosure, "")
	<-done
	bound := throttledBound(start)
	if got := channels.voiceLookups.Load(); got > bound {
		t.Errorf("%d voice frames made %d lookups, want at most %d", frames, got, bound)
	}
	// One broadcast per report, and one for the leave on disconnect.
	if got := heard.Load(); got > bound+1 {
		t.Errorf("%d voice frames made %d broadcasts, want at most %d", frames, got, bound+1)
	}
	_ = ada.conn.Close(websocket.StatusNormalClosure, "")
}

// Typing somewhere the sender may not post does not start that channel's
// interval, so their next, allowed frame there is still relayed.
func TestRefusedTypingDoesNotStartTheInterval(t *testing.T) {
	_, _, srv := newTestGateway(t, fakeMembers{
		"casey": {"s1"}, "ada": {"s1"},
	}, fakeVoiceChannels{})

	ada := dial(t, srv, "ada")
	ada.waitFor(presenceOf("ada"))
	casey := dial(t, srv, "casey")
	ada.waitFor(presenceOf("casey"))

	typing := func(spaceID string) *realtimev1.ClientEvent {
		return &realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_Typing{Typing: &realtimev1.Typing{SpaceId: spaceID, ChannelId: "c1"}}}
	}
	casey.send(typing("s9"))
	casey.send(typing("s1"))
	if ada.waitFor(func(event *realtimev1.ServerEvent) bool { return event.GetUserTyping() != nil }) == nil {
		t.Fatal("ada never saw casey typing after a refused frame for the same channel")
	}
	casey.send(typing("s1"))
	if ev := ada.next(300 * time.Millisecond); ev != nil {
		t.Fatalf("a second typing frame inside the interval was relayed: %v", ev)
	}
	_ = casey.conn.Close(websocket.StatusNormalClosure, "")
	_ = ada.conn.Close(websocket.StatusNormalClosure, "")
}

// Typing in a thread goes out with its root and keeps an interval of its
// own, so typing in the channel a moment before does not hold it back.
func TestThreadTypingHasItsOwnInterval(t *testing.T) {
	_, _, srv := newTestGateway(t, fakeMembers{
		"casey": {"s1"}, "ada": {"s1"},
	}, fakeVoiceChannels{})

	ada := dial(t, srv, "ada")
	ada.waitFor(presenceOf("ada"))
	casey := dial(t, srv, "casey")
	ada.waitFor(presenceOf("casey"))

	typing := func(rootID string) *realtimev1.ClientEvent {
		return &realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_Typing{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "c1", ThreadRootId: rootID}}}
	}
	seen := func() *realtimev1.UserTyping {
		event := ada.waitFor(func(event *realtimev1.ServerEvent) bool { return event.GetUserTyping() != nil })
		if event == nil {
			return nil
		}
		return event.GetUserTyping()
	}
	casey.send(typing(""))
	if hint := seen(); hint == nil || hint.ThreadRootId != "" {
		t.Fatalf("channel typing = %v, want it with no thread", hint)
	}
	casey.send(typing("m1"))
	if hint := seen(); hint == nil || hint.ThreadRootId != "m1" || hint.ChannelId != "c1" {
		t.Fatalf("thread typing = %v, want channel c1 and thread m1", hint)
	}
	casey.send(typing("m1"))
	if ev := ada.next(300 * time.Millisecond); ev != nil {
		t.Fatalf("a second thread typing frame inside the interval was relayed: %v", ev)
	}
	_ = casey.conn.Close(websocket.StatusNormalClosure, "")
	_ = ada.conn.Close(websocket.StatusNormalClosure, "")
}

// gatedChannels holds every voice channel lookup until release is closed,
// and says when one has started.
type gatedChannels struct {
	voice   fakeVoiceChannels
	started chan struct{}
	release chan struct{}
}

func (channels gatedChannels) VoiceChannelSpace(ctx context.Context, channelID string) (string, bool, error) {
	channels.started <- struct{}{}
	<-channels.release
	return channels.voice.VoiceChannelSpace(ctx, channelID)
}

func (gatedChannels) ChannelPeople(context.Context, string) ([]string, bool, error) {
	return nil, false, nil
}

// A voice report still being resolved when the server ends the socket must
// not leave the person in the channel once the connection is gone. A
// write failing is an exit that runs the cleanup without closing the
// socket first, so a reader still resolving the report used to land it
// after the cleanup.
func TestVoiceReportInFlightAtTeardownLeavesNoParticipant(t *testing.T) {
	channels := gatedChannels{voice: fakeVoiceChannels{"v1": "s1"}, started: make(chan struct{}, 1), release: make(chan struct{})}
	gw, bus, srv := newTestGateway(t, fakeMembers{"casey": {"s1"}}, channels)

	casey := dial(t, srv, "casey")
	casey.waitFor(presenceOf("casey"))
	casey.send(voiceEvent("v1", false))
	select {
	case <-channels.started:
	case <-time.After(2 * time.Second):
		t.Fatal("the voice report was never looked up")
	}
	// The peer vanishes, and the next event the server forwards fails to
	// write. Give that exit time to run before the lookup finishes.
	// The first write after the drop can still succeed; the reset makes
	// the next one fail.
	_ = casey.conn.CloseNow()
	for range 3 {
		bus.Publish("space:s1", events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_Ping{Ping: &realtimev1.Ping{}},
		}))
		time.Sleep(100 * time.Millisecond)
	}
	close(channels.release)

	deadline := time.Now().Add(2 * time.Second)
	for gw.ConnectionCount() != 0 {
		if time.Now().After(deadline) {
			t.Fatal("the connection never closed")
		}
		time.Sleep(10 * time.Millisecond)
	}
	// The report's state, if it lands at all, must go with the connection.
	time.Sleep(200 * time.Millisecond)
	if count := gw.VoiceParticipantCount(); count != 0 {
		t.Fatalf("%d voice participants left after the connection closed", count)
	}
}

// peopledChannels is a lookup in which one channel has a people list, as
// a private channel or a direct message does, and counts its lookups.
type peopledChannels struct {
	channelID string
	people    []string
	lookups   atomic.Int64
}

func (*peopledChannels) VoiceChannelSpace(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (channels *peopledChannels) ChannelPeople(_ context.Context, channelID string) ([]string, bool, error) {
	channels.lookups.Add(1)
	switch channelID {
	case channels.channelID:
		return channels.people, true, nil
	case "empty":
		// A private channel nobody is in.
		return nil, true, nil
	case "unknown":
		return nil, false, errors.New("the database is away")
	}
	return nil, false, nil
}

// Typing in a private channel goes to its people whatever space id the
// client sends, and a public channel is asked about once per connection.
func TestTypingInAPrivateChannelReachesItsPeopleOnly(t *testing.T) {
	channels := &peopledChannels{channelID: "secret", people: []string{"alice", "bob"}}
	_, _, srv := newTestGateway(t, fakeMembers{
		"alice": {"s1"}, "bob": {"s1"}, "carol": {"s1"},
	}, channels)
	alice, bob, carol := dial(t, srv, "alice"), dial(t, srv, "bob"), dial(t, srv, "carol")
	for _, connection := range []*client{alice, bob, carol} {
		if connection.next(time.Second).GetReady() == nil {
			t.Fatal("no ready frame")
		}
	}
	typing := func(event *realtimev1.ServerEvent) bool { return event.GetUserTyping() != nil }
	type hint = realtimev1.ClientEvent_Typing

	// With the space id, as a client that does not know better sends it.
	alice.send(&realtimev1.ClientEvent{Payload: &hint{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "secret"}}})
	if event := bob.waitFor(typing); event == nil || event.GetUserTyping().ChannelId != "secret" {
		t.Fatal("someone in the private channel never saw the typing hint")
	}
	// Someone outside the channel typing "in" it reaches nobody. Neither
	// does a hint in a private channel nobody is in, nor one the lookup
	// failed for: an empty or unknown answer is not "public".
	carol.send(&realtimev1.ClientEvent{Payload: &hint{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "secret"}}})
	carol.send(&realtimev1.ClientEvent{Payload: &hint{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "empty"}}})
	carol.send(&realtimev1.ClientEvent{Payload: &hint{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "unknown"}}})
	alice.send(&realtimev1.ClientEvent{Payload: &hint{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "empty"}}})
	alice.send(&realtimev1.ClientEvent{Payload: &hint{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "unknown"}}})
	// A public channel's hint is what carol sees next, proving the private
	// one never reached her.
	alice.send(&realtimev1.ClientEvent{Payload: &hint{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "general"}}})
	if event := carol.waitFor(typing); event == nil || event.GetUserTyping().ChannelId != "general" {
		t.Fatalf("someone outside the private channel was sent %v, want only the public hint", event)
	}
	if event := bob.waitFor(typing); event == nil || event.GetUserTyping().ChannelId != "general" {
		t.Fatalf("bob was sent %v, want the public hint: carol's hint in the private channel must reach nobody", event)
	}

	// Carol's connection handles her frames in order, so once her public
	// hint arrives her three above have made their lookups.
	fromCarol := func(event *realtimev1.ServerEvent) bool {
		return event.GetUserTyping().GetUserId() == "carol" && event.GetUserTyping().GetChannelId() == "general"
	}
	carol.send(&realtimev1.ClientEvent{Payload: &hint{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "general"}}})
	if bob.waitFor(fromCarol) == nil {
		t.Fatal("carol's public hint went missing")
	}

	// A public channel is asked about once per connection: the next hint,
	// once the relay interval has passed, costs no lookup.
	before := channels.lookups.Load()
	time.Sleep(2100 * time.Millisecond)
	alice.send(&realtimev1.ClientEvent{Payload: &hint{Typing: &realtimev1.Typing{SpaceId: "s1", ChannelId: "general"}}})
	fromAlice := func(event *realtimev1.ServerEvent) bool { return event.GetUserTyping().GetUserId() == "alice" }
	if carol.waitFor(fromAlice) == nil {
		t.Fatal("the second public hint went missing")
	}
	if extra := channels.lookups.Load() - before; extra != 0 {
		t.Errorf("a second hint in a public channel made %d lookups, want none", extra)
	}
}
