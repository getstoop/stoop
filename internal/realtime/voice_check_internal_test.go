package realtime

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/events"
)

// The rooms in these tests: "porch" is a public voice channel of space
// s1, "den" a private one whose people are ada and eve, "quiet" one of
// ours with voice off, "elsewhere" not one of ours.

// fakeRooms stands in for LiveKit.
type fakeRooms struct {
	mu        sync.Mutex
	rooms     map[string][]RoomParticipant
	listErr   error
	roomErr   map[string]error
	removeErr error
	listCalls int
	roomCalls int
	removed   []string // room/user
	// during runs inside a participants call, after LiveKit has answered;
	// onRemove after a removal.
	during   func(room string)
	onRemove func(room string)
}

func (f *fakeRooms) OccupiedRooms(context.Context) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.listCalls++
	if f.listErr != nil {
		return nil, f.listErr
	}
	var names []string
	for name, people := range f.rooms {
		if len(people) > 0 {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	return names, nil
}

func (f *fakeRooms) RoomParticipants(_ context.Context, room string) ([]RoomParticipant, error) {
	f.mu.Lock()
	f.roomCalls++
	people, err := slices.Clone(f.rooms[room]), f.roomErr[room]
	during := f.during
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	if during != nil {
		during(room)
	}
	return people, nil
}

func (f *fakeRooms) RemoveParticipantOnce(_ context.Context, room, userID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.removeErr != nil {
		return f.removeErr
	}
	f.removed = append(f.removed, room+"/"+userID)
	f.rooms[room] = slices.DeleteFunc(f.rooms[room], func(p RoomParticipant) bool { return p.UserID == userID })
	if f.onRemove != nil {
		onRemove := f.onRemove
		f.mu.Unlock()
		onRemove(room)
		f.mu.Lock()
	}
	return nil
}

func (f *fakeRooms) put(room string, people ...RoomParticipant) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.rooms[room] = people
}

func (f *fakeRooms) removals() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.removed)
}

// fakeAccess answers who may be in which room.
type fakeAccess struct {
	mu    sync.Mutex
	rooms map[string]RoomAccess
	err   map[string]error
	calls int
}

func (f *fakeAccess) VoiceRoomAccess(_ context.Context, room string, userIDs []string) (RoomAccess, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if err := f.err[room]; err != nil {
		return RoomAccess{}, err
	}
	access := f.rooms[room]
	var allowed []string
	for _, id := range userIDs {
		if slices.Contains(access.Allowed, id) {
			allowed = append(allowed, id)
		}
	}
	access.Allowed = allowed
	return access, nil
}

func (f *fakeAccess) allow(room string, userIDs ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	access := f.rooms[room]
	access.Allowed = userIDs
	f.rooms[room] = access
}

// denPeople answers ChannelPeople for the private channel.
type denPeople struct{}

func (denPeople) VoiceChannelSpace(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (denPeople) ChannelPeople(_ context.Context, channelID string) ([]string, bool, error) {
	if channelID == "den" {
		return []string{"ada", "eve"}, true, nil
	}
	return nil, false, nil
}

type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(data []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(data)
}

func (b *lockedBuffer) count(text string) int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return strings.Count(b.buf.String(), text)
}

type checkRig struct {
	t       *testing.T
	check   *VoiceCheck
	voice   *voiceState
	rooms   *fakeRooms
	access  *fakeAccess
	clock   time.Time
	space   *events.Subscription
	eve     *events.Subscription
	logs    *lockedBuffer
	gateway *Gateway
}

func newCheckRig(t *testing.T) *checkRig {
	t.Helper()
	logs := &lockedBuffer{}
	bus := events.NewInProcBus()
	gateway := NewGateway(bus, nil, noMembers{}, denPeople{}, []string{"*"}, slog.New(slog.NewTextHandler(logs, nil)))
	rig := &checkRig{
		t:     t,
		voice: gateway.voice,
		rooms: &fakeRooms{rooms: map[string][]RoomParticipant{}, roomErr: map[string]error{}},
		access: &fakeAccess{err: map[string]error{}, rooms: map[string]RoomAccess{
			"porch": {Ours: true, SpaceID: "s1"},
			"den":   {Ours: true, SpaceID: "s1", Private: true},
			"quiet": {Ours: true, SpaceID: "s1"},
			"hall":  {Ours: true, SpaceID: "s1"},
		}},
		clock:   time.Unix(1_800_000_000, 0),
		space:   bus.Subscribe(events.SpaceTopic("s1")),
		eve:     bus.Subscribe(events.UserTopic("eve")),
		logs:    logs,
		gateway: gateway,
	}
	t.Cleanup(rig.space.Close)
	t.Cleanup(rig.eve.Close)
	rig.check = NewVoiceCheck(gateway, rig.rooms, rig.access)
	rig.check.now = func() time.Time { return rig.clock }
	return rig
}

// pass moves the clock on and makes one pass.
func (rig *checkRig) pass(after time.Duration) {
	rig.clock = rig.clock.Add(after)
	rig.check.pass(context.Background())
}

// heard drains what a subscription has been told about voice.
func heard(sub *events.Subscription) []*realtimev1.VoiceStateChanged {
	var out []*realtimev1.VoiceStateChanged
	for {
		select {
		case event := <-sub.Events():
			if changed := event.GetVoiceStateChanged(); changed != nil {
				out = append(out, changed)
			}
		default:
			return out
		}
	}
}

func (rig *checkRig) wantHeard(sub *events.Subscription, when string, want ...string) {
	rig.t.Helper()
	var got []string
	for _, changed := range heard(sub) {
		verb := "left"
		if changed.Joined {
			verb = "in"
		}
		got = append(got, changed.Participant.UserId+" "+verb+" "+changed.Participant.ChannelId)
	}
	if !slices.Equal(got, want) {
		rig.t.Errorf("%s: heard %q, want %q", when, got, want)
	}
}

func (rig *checkRig) wantEntry(userID, channel string, conn uint64) {
	rig.t.Helper()
	entry := rig.voice.entryOf(userID)
	switch {
	case channel == "" && entry != nil:
		rig.t.Errorf("%s is listed in %s, want no entry", userID, entry.channel)
	case channel == "":
	case entry == nil:
		rig.t.Errorf("%s has no entry, want one in %s", userID, channel)
	case entry.channel != channel || entry.conn != conn:
		rig.t.Errorf("%s is listed in %s by connection %d, want %s by %d", userID, entry.channel, entry.conn, channel, conn)
	}
}

// report lists someone the way a client's report does.
func (rig *checkRig) report(userID string, conn uint64, channel string) {
	spaceID, private := "s1", channel == "den"
	rig.voice.set(userID, conn, spaceID, private, &realtimev1.VoiceState{ChannelId: channel})
}

// Point 1: with nobody in a room, one request is all; an empty roster
// is no reason to skip it.
func TestVoiceCheckAsksOnceWhenNobodyIsInARoom(t *testing.T) {
	rig := newCheckRig(t)
	rig.rooms.put("porch") // open, but empty
	rig.pass(0)
	if rig.rooms.listCalls != 1 || rig.rooms.roomCalls != 0 || rig.access.calls != 0 {
		t.Errorf("list %d, participants %d, access %d; want 1, 0, 0", rig.rooms.listCalls, rig.rooms.roomCalls, rig.access.calls)
	}
}

// Point 4: someone who may be there but never said so is listed once
// they have been there 30 s, and announced like any join.
func TestVoiceCheckListsSomeoneUnlisted(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada", Camera: true})

	rig.pass(0)
	rig.pass(15 * time.Second)
	rig.pass(13 * time.Second)
	rig.wantEntry("ada", "", 0)
	rig.wantHeard(rig.space, "before 30 s")

	// Two passes on, a moment short of 30 s, as a ticker may land.
	rig.pass(1900 * time.Millisecond)
	rig.wantEntry("ada", "porch", noConnection)
	rig.wantHeard(rig.space, "at 30 s", "ada in porch")
	public, _ := rig.voice.participantsIn([]string{"s1"})
	if len(public) != 1 || !public[0].Camera || public[0].Muted || public[0].Deafened {
		t.Errorf("snapshot = %v, want ada with her camera on", public)
	}
	if rig.gateway.VoiceParticipantCount() != 1 || rig.gateway.VoiceRoomCount() != 1 {
		t.Errorf("gauges = %d, %d; want 1, 1", rig.gateway.VoiceParticipantCount(), rig.gateway.VoiceRoomCount())
	}
	if len(rig.rooms.removals()) != 0 {
		t.Errorf("removed %v, want nobody", rig.rooms.removals())
	}
}

// A private channel's added entry goes to its people, as a report's does.
func TestVoiceCheckAnnouncesAPrivateChannelToItsPeople(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("den", "ada")
	rig.rooms.put("den", RoomParticipant{UserID: "ada"})
	rig.pass(0)
	rig.pass(30 * time.Second)
	rig.wantHeard(rig.eve, "eve", "ada in den")
	rig.wantHeard(rig.space, "the space")
}

// Point 4: the wait starts again if they are listed meanwhile, or leave.
func TestVoiceCheckWaitStartsOver(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"})

	rig.pass(0)
	rig.report("ada", 5, "porch")
	rig.pass(15 * time.Second)
	rig.voice.clearOwnedBy("ada", 5)
	rig.pass(15 * time.Second) // seen again: the wait starts here
	rig.pass(15 * time.Second)
	rig.wantEntry("ada", "", 0)
	rig.pass(15 * time.Second)
	rig.wantEntry("ada", "porch", noConnection)

	rig.access.allow("porch", "ada", "bob")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"}, RoomParticipant{UserID: "bob"})
	rig.pass(15 * time.Second)
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"})
	rig.pass(15 * time.Second) // bob left
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"}, RoomParticipant{UserID: "bob"})
	rig.pass(15 * time.Second) // and is back: the wait starts here
	rig.pass(15 * time.Second)
	rig.wantEntry("bob", "", 0)
	rig.pass(15 * time.Second)
	rig.wantEntry("bob", "porch", noConnection)
}

// Point 3: whoever may not be there is removed on the first pass, taken
// off the roster if listed in that channel, and logged.
func TestVoiceCheckRemovesWhoeverMayNotBeThere(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada")
	rig.rooms.put("porch",
		RoomParticipant{UserID: "ada"}, RoomParticipant{UserID: "bob"},
		RoomParticipant{UserID: "cyd"}, RoomParticipant{UserID: "dan"})
	rig.report("ada", 1, "porch")
	rig.report("bob", 2, "porch")
	rig.report("dan", 4, "den") // listed elsewhere: that entry is not this room's

	rig.pass(0)
	want := []string{"porch/bob", "porch/cyd", "porch/dan"}
	if got := rig.rooms.removals(); !slices.Equal(got, want) {
		t.Errorf("removed %v, want %v", got, want)
	}
	rig.wantEntry("ada", "porch", 1)
	rig.wantEntry("bob", "", 0)
	rig.wantEntry("cyd", "", 0)
	rig.wantEntry("dan", "den", 4)
	rig.wantHeard(rig.space, "the space", "bob left porch")
	if n := rig.logs.count("removed someone from a voice room"); n != 3 {
		t.Errorf("logged %d removals, want 3", n)
	}
}

// Point 7: a room of ours with voice off has nobody allowed in it; a room
// that is not ours is left alone, however long anyone is in it.
func TestVoiceCheckRoomsThatAreNotOpenOrNotOurs(t *testing.T) {
	rig := newCheckRig(t)
	rig.rooms.put("quiet", RoomParticipant{UserID: "ada"})
	rig.rooms.put("elsewhere", RoomParticipant{UserID: "ada"}, RoomParticipant{UserID: "zed"})
	for range 4 {
		rig.pass(15 * time.Second)
	}
	if got, want := rig.rooms.removals(), []string{"quiet/ada"}; !slices.Equal(got, want) {
		t.Errorf("removed %v, want %v", got, want)
	}
	rig.wantEntry("ada", "", 0)
	rig.wantEntry("zed", "", 0)
}

// Point 5: an added entry follows LiveKit's tracks, announced only when
// they change, gives way to a report, and goes when LiveKit no longer
// has the person there.
func TestVoiceCheckKeepsAnAddedEntry(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada", "bob")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"}, RoomParticipant{UserID: "bob"})
	rig.pass(0)
	rig.pass(30 * time.Second)
	heard(rig.space)

	rig.rooms.put("porch", RoomParticipant{UserID: "ada", Muted: true}, RoomParticipant{UserID: "bob"})
	rig.pass(15 * time.Second)
	rig.wantHeard(rig.space, "ada muted", "ada in porch")
	if entry := rig.voice.entryOf("ada"); !entry.muted {
		t.Errorf("ada's entry = %+v, want muted", entry)
	}
	rig.pass(15 * time.Second)
	rig.wantHeard(rig.space, "nothing changed")

	// A client's report replaces the entry, and the check leaves that alone.
	rig.report("ada", 9, "porch")
	rig.rooms.put("porch", RoomParticipant{UserID: "bob"})
	rig.pass(15 * time.Second)
	rig.wantEntry("ada", "porch", 9)

	rig.rooms.put("porch")
	rig.pass(15 * time.Second)
	rig.wantEntry("bob", "", 0)
	rig.wantEntry("ada", "porch", 9)
	rig.wantHeard(rig.space, "bob gone", "bob left porch")
}

// Point 6: what could not be answered changes nothing, one room's failure
// does not stop the others, and a long outage is logged twice: when it
// starts and when it ends.
func TestVoiceCheckChangesNothingItCannotAnswer(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada", "bob")
	rig.access.allow("den", "ada")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"})
	rig.pass(0)
	rig.pass(30 * time.Second)
	rig.wantEntry("ada", "porch", noConnection)
	heard(rig.space)

	// bob arrives and stays unlisted.
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"}, RoomParticipant{UserID: "bob"})
	rig.pass(15 * time.Second)

	rig.rooms.listErr = errors.New("connection refused")
	rig.pass(15 * time.Second)
	rig.pass(15 * time.Second)
	rig.rooms.listErr = nil
	rig.rooms.roomErr["porch"] = errors.New("timeout")
	// Neither cyd in porch nor eve in den may be there.
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"}, RoomParticipant{UserID: "bob"}, RoomParticipant{UserID: "cyd"})
	rig.rooms.put("den", RoomParticipant{UserID: "eve"})
	rig.pass(15 * time.Second)
	delete(rig.rooms.roomErr, "porch")
	rig.access.err["porch"] = errors.New("database down")
	rig.pass(15 * time.Second)

	rig.wantEntry("ada", "porch", noConnection)
	rig.wantEntry("bob", "", 0)
	if got, want := rig.rooms.removals(), []string{"den/eve"}; !slices.Equal(got, want) {
		t.Errorf("removed %v, want %v", got, want)
	}
	rig.wantHeard(rig.space, "while failing")
	if n := rig.logs.count("level=WARN"); n != 1 {
		t.Errorf("logged %d warnings through the outage, want 1", n)
	}

	delete(rig.access.err, "porch")
	rig.pass(15 * time.Second)
	if n := rig.logs.count("answer again"); n != 1 {
		t.Errorf("logged the recovery %d times, want 1", n)
	}
	// bob's wait ran on through the outage.
	rig.wantEntry("bob", "porch", noConnection)
	if got := rig.rooms.removals(); !slices.Contains(got, "porch/cyd") {
		t.Errorf("removed %v, want cyd out of porch once it could be asked", got)
	}
	rig.pass(15 * time.Second)
	if n := rig.logs.count("answer again"); n != 1 {
		t.Errorf("logged the recovery %d times, want 1", n)
	}
}

// A removal that fails is tried again the next pass, without a warning
// each time.
func TestVoiceCheckRetriesAFailedRemoval(t *testing.T) {
	rig := newCheckRig(t)
	rig.rooms.put("porch", RoomParticipant{UserID: "bob"})
	rig.rooms.removeErr = errors.New("connection refused")
	rig.pass(0)
	rig.pass(15 * time.Second)
	rig.rooms.removeErr = nil
	rig.pass(15 * time.Second)
	if got, want := rig.rooms.removals(), []string{"porch/bob"}; !slices.Equal(got, want) {
		t.Errorf("removed %v, want %v", got, want)
	}
	if rig.logs.count("level=WARN") != 1 || rig.logs.count("answer again") != 1 {
		t.Errorf("logs:\n%s", rig.logs.buf.String())
	}
}

// An account has one room. Listed in porch by a report while LiveKit also
// has them in the den, they are removed from the den once they have been
// there the wait, and their listing is untouched. A modified client that
// reports porch while only in the den is removed from it the same way.
func TestVoiceCheckRemovesFromARoomNotListedIn(t *testing.T) {
	for _, alsoInPorch := range []bool{true, false} {
		rig := newCheckRig(t)
		rig.access.allow("porch", "ada")
		rig.access.allow("den", "ada")
		rig.report("ada", 1, "porch")
		if alsoInPorch {
			rig.rooms.put("porch", RoomParticipant{UserID: "ada"})
		}
		rig.rooms.put("den", RoomParticipant{UserID: "ada"})
		rig.pass(0)
		for range 3 {
			rig.pass(15 * time.Second)
		}
		rig.pass(13 * time.Second)
		if got := rig.rooms.removals(); len(got) != 0 {
			t.Errorf("also in porch %v: removed %v before the wait", alsoInPorch, got)
		}
		rig.pass(1900 * time.Millisecond)
		if got, want := rig.rooms.removals(), []string{"den/ada"}; !slices.Equal(got, want) {
			t.Errorf("also in porch %v: removed %v, want %v", alsoInPorch, got, want)
		}
		rig.wantEntry("ada", "porch", 1)
		rig.wantHeard(rig.space, "the space")
		rig.wantHeard(rig.eve, "the den's people")
		if n := rig.logs.count("not listed in"); n != 1 {
			t.Errorf("logged %d removals from a second room, want 1", n)
		}
	}
}

// An entry the check added counts only while LiveKit still has them in
// its room: in both, the other room is left; moved, the old entry goes
// and the new room is added, never a removal from it.
func TestVoiceCheckAddedEntryInTwoRooms(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada")
	rig.access.allow("den", "ada")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"})
	rig.pass(0)
	rig.pass(30 * time.Second)
	rig.wantEntry("ada", "porch", noConnection)
	heard(rig.space)

	// Into the den as well: out of it after the wait.
	rig.rooms.put("den", RoomParticipant{UserID: "ada"})
	for range 4 {
		rig.pass(15 * time.Second)
	}
	if got := rig.rooms.removals(); len(got) != 0 {
		t.Errorf("removed %v before the wait", got)
	}
	rig.pass(15 * time.Second)
	if got, want := rig.rooms.removals(), []string{"den/ada"}; !slices.Equal(got, want) {
		t.Errorf("removed %v, want %v", got, want)
	}
	rig.wantEntry("ada", "porch", noConnection)

	// Moved: the den (first by name, so checked first) is not where she
	// is listed, but porch no longer has her.
	rig.rooms.put("den", RoomParticipant{UserID: "ada"})
	rig.pass(15 * time.Second)
	rig.rooms.put("porch")
	rig.pass(15 * time.Second)
	rig.wantEntry("ada", "", 0)
	rig.wantHeard(rig.space, "porch left", "ada left porch")
	rig.pass(15 * time.Second)
	rig.wantEntry("ada", "den", noConnection)
	if got := rig.rooms.removals(); len(got) != 1 {
		t.Errorf("removed %v, want only the first den removal", got)
	}
}

// An added entry whose room can't answer says nothing about the other room.
func TestVoiceCheckAddedEntryUnansweredLeavesTheOtherRoom(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada")
	rig.access.allow("den", "ada")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"})
	rig.pass(0)
	rig.pass(30 * time.Second)
	rig.rooms.put("den", RoomParticipant{UserID: "ada"})
	rig.rooms.roomErr["porch"] = errors.New("timeout")
	for range 4 {
		rig.pass(15 * time.Second)
	}
	if got := rig.rooms.removals(); len(got) != 0 {
		t.Errorf("removed %v, want nobody while porch can't answer", got)
	}
	rig.wantEntry("ada", "porch", noConnection)
}

// Unlisted in two rooms: one is added, the same one every pass, and they
// are removed from the other, never from both.
func TestVoiceCheckUnlistedInTwoRooms(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "bob")
	rig.access.allow("den", "bob")
	rig.rooms.put("porch", RoomParticipant{UserID: "bob"})
	rig.rooms.put("den", RoomParticipant{UserID: "bob"})
	for range 5 {
		rig.pass(15 * time.Second)
	}
	rig.wantEntry("bob", "den", noConnection)
	if got, want := rig.rooms.removals(), []string{"porch/bob"}; !slices.Equal(got, want) {
		t.Errorf("removed %v, want %v", got, want)
	}
	rig.wantHeard(rig.eve, "the den's people", "bob in den")
	rig.wantHeard(rig.space, "the space")

	// Seen in porch first: porch, ripe a pass before the den.
	rig = newCheckRig(t)
	rig.access.allow("porch", "bob")
	rig.access.allow("den", "bob")
	rig.rooms.put("porch", RoomParticipant{UserID: "bob"})
	rig.pass(0)
	rig.rooms.put("den", RoomParticipant{UserID: "bob"})
	for range 5 {
		rig.pass(15 * time.Second)
	}
	rig.wantEntry("bob", "porch", noConnection)
	if got, want := rig.rooms.removals(), []string{"den/bob"}; !slices.Equal(got, want) {
		t.Errorf("removed %v, want %v", got, want)
	}
}

// An ordinary move from porch to the den, still in porch for a moment: the
// report lands within the wait, and nobody is removed.
func TestVoiceCheckLetsAMoveThrough(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada")
	rig.access.allow("den", "ada")
	rig.report("ada", 1, "porch")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"})
	rig.rooms.put("den", RoomParticipant{UserID: "ada"})
	rig.pass(0)
	rig.report("ada", 1, "den")
	rig.rooms.put("porch")
	for range 4 {
		rig.pass(15 * time.Second)
	}
	if got := rig.rooms.removals(); len(got) != 0 {
		t.Errorf("removed %v, want nobody", got)
	}
	rig.wantEntry("ada", "den", 1)
}

// The listing is read again right before each removal: a report that
// moves the person while a pass removes them stops the rest.
func TestVoiceCheckRereadsBeforeRemoving(t *testing.T) {
	rig := newCheckRig(t)
	for _, room := range []string{"porch", "den", "hall"} {
		rig.access.allow(room, "ada")
		rig.rooms.put(room, RoomParticipant{UserID: "ada"})
	}
	rig.report("ada", 1, "porch")
	rig.pass(0)
	rig.rooms.onRemove = func(room string) {
		other := map[string]string{"den": "hall", "hall": "den"}[room]
		rig.report("ada", 1, other)
	}
	rig.pass(strayWait)
	if got := rig.rooms.removals(); len(got) != 1 {
		t.Errorf("removed %v, want only the first", got)
	}
}

// Two devices each reporting: the newest report is the listing, the other
// device is dropped from its room after the wait, and its leave report
// can't clear what the other connection owns.
func TestVoiceCheckTwoDevices(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada")
	rig.access.allow("den", "ada")
	rig.report("ada", 1, "porch")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"})
	rig.pass(0)
	rig.report("ada", 2, "den")
	rig.rooms.put("den", RoomParticipant{UserID: "ada"})
	for range 4 {
		rig.pass(15 * time.Second)
	}
	if got := rig.rooms.removals(); len(got) != 0 {
		t.Errorf("removed %v before the wait", got)
	}
	rig.pass(15 * time.Second)
	if got, want := rig.rooms.removals(), []string{"porch/ada"}; !slices.Equal(got, want) {
		t.Errorf("removed %v, want %v", got, want)
	}
	// The computer, dropped, says it left.
	if left := rig.voice.clearOwnedBy("ada", 1); left != nil {
		t.Errorf("the dropped device's leave cleared %+v", left)
	}
	rig.wantEntry("ada", "den", 2)
}

// A report that lands while a pass is under way wins over what the pass
// found before it.
func TestVoiceCheckLetsAReportDuringAPassWin(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"})
	rig.pass(0)
	rig.rooms.during = func(string) { rig.report("ada", 4, "porch") }
	rig.pass(30 * time.Second)
	rig.wantEntry("ada", "porch", 4)
	rig.wantHeard(rig.space, "the check's join")
}

// The voice state's own guards: an entry is added only for someone with
// none, and an added entry is taken off or refreshed only while no
// connection owns it, in that channel.
func TestUnownedEntriesGiveWayToReports(t *testing.T) {
	voice := newVoiceState()
	added := voiceEntry{spaceID: "s1", channel: "porch"}
	if voice.addUnowned("ada", added) == nil {
		t.Fatal("added nothing for someone with no entry")
	}
	if voice.addUnowned("ada", voiceEntry{spaceID: "s1", channel: "den"}) != nil {
		t.Error("added over an existing entry")
	}
	if voice.clearUnowned("ada", "den") != nil {
		t.Error("cleared an entry in another channel")
	}
	voice.set("ada", 3, "s1", false, &realtimev1.VoiceState{ChannelId: "porch"})
	if voice.clearUnowned("ada", "porch") != nil {
		t.Error("cleared an entry a report owns")
	}
	if voice.refreshUnowned("ada", voiceEntry{spaceID: "s1", channel: "porch", muted: true}) != nil {
		t.Error("refreshed an entry a report owns")
	}
	if entry := voice.entryOf("ada"); entry.conn != 3 || entry.muted {
		t.Errorf("entry = %+v, want the report's", entry)
	}
	// And no connection closing takes an added entry with it.
	voice.clearOwnedBy("ada", 3)
	voice.addUnowned("ada", added)
	if voice.clearOwnedBy("ada", 7) != nil || voice.entryOf("ada") == nil {
		t.Error("a connection closing cleared an added entry")
	}
}

// Passes never overlap, each is cut off at its timeout, and Run stops
// when told to.
func TestVoiceCheckRunsOnePassAtATime(t *testing.T) {
	gateway := NewGateway(events.NewInProcBus(), nil, noMembers{}, noChannels{}, []string{"*"}, slog.Default())
	rooms := &blockingRooms{}
	check := NewVoiceCheck(gateway, rooms, &fakeAccess{})
	check.interval, check.timeout = time.Millisecond, 20*time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		check.Run(ctx)
		close(done)
	}()
	deadline := time.Now().Add(5 * time.Second)
	for rooms.cutOff.Load() < 3 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not stop")
	}
	if rooms.cutOff.Load() < 3 || rooms.most.Load() != 1 {
		t.Errorf("passes cut off %d, most at once %d; want 3 or more, and 1", rooms.cutOff.Load(), rooms.most.Load())
	}
}

// blockingRooms is a LiveKit that never answers.
type blockingRooms struct {
	now, most, cutOff atomic.Int64
}

func (b *blockingRooms) OccupiedRooms(ctx context.Context) ([]string, error) {
	running := b.now.Add(1)
	defer b.now.Add(-1)
	for {
		most := b.most.Load()
		if running <= most || b.most.CompareAndSwap(most, running) {
			break
		}
	}
	<-ctx.Done()
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		b.cutOff.Add(1)
	}
	return nil, ctx.Err()
}

func (b *blockingRooms) RoomParticipants(context.Context, string) ([]RoomParticipant, error) {
	return nil, nil
}

func (b *blockingRooms) RemoveParticipantOnce(context.Context, string, string) error { return nil }

// For the race detector: passes beside reports, leaves and snapshots.
func TestVoiceCheckBesideReports(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "ada", "bob")
	rig.rooms.put("porch", RoomParticipant{UserID: "ada"}, RoomParticipant{UserID: "bob"})
	ctx, cancel := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := uint64(1); ctx.Err() == nil; i++ {
			rig.report("ada", i, "porch")
			rig.voice.participantsIn([]string{"s1"})
			rig.voice.clearOwnedBy("ada", i)
		}
	}()
	for range 50 {
		rig.pass(30 * time.Second)
	}
	cancel()
	wg.Wait()
	rig.wantEntry("bob", "porch", noConnection)
}

// A room that can't answer does not move someone's wait to another room
// they are in, which would start it over.
func TestVoiceCheckWaitSurvivesAFailingRoom(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "bob")
	rig.access.allow("den", "bob")
	rig.rooms.put("porch", RoomParticipant{UserID: "bob"})
	rig.rooms.put("den", RoomParticipant{UserID: "bob"})
	rig.pass(0)
	rig.pass(15 * time.Second)
	rig.rooms.roomErr["den"] = errors.New("timeout")
	rig.pass(15 * time.Second) // porch is ripe, but the den would be first
	rig.wantEntry("bob", "", 0)
	delete(rig.rooms.roomErr, "den")
	rig.pass(15 * time.Second)
	rig.wantEntry("bob", "den", noConnection)
	if got := rig.rooms.removals(); len(got) != 0 {
		t.Errorf("removed %v at the add, want the removal at %v", got, strayWait)
	}
	rig.pass(15 * time.Second)
	if got, want := rig.rooms.removals(), []string{"porch/bob"}; !slices.Equal(got, want) {
		t.Errorf("removed %v, want %v", got, want)
	}
}

// Someone who may not be in a room stays listed until the removal
// succeeds: a failed one leaves them on the call, and hiding them then is
// what the check is for. Once it works they leave the roster, announced
// once, by channel, so a report of another room that landed meanwhile stays.
func TestVoiceCheckUnlistsOnlyOnceRemoved(t *testing.T) {
	rig := newCheckRig(t)
	rig.access.allow("porch", "bob", "cyd", "dan")
	rig.rooms.put("porch", RoomParticipant{UserID: "bob"}, RoomParticipant{UserID: "cyd"}, RoomParticipant{UserID: "dan"})
	rig.report("bob", 2, "porch")
	rig.report("dan", 4, "porch")
	rig.pass(0)
	rig.pass(30 * time.Second)
	rig.wantEntry("cyd", "porch", noConnection)
	heard(rig.space)

	rig.access.allow("porch") // nobody may be there now
	rig.rooms.removeErr = errors.New("connection refused")
	rig.pass(15 * time.Second)
	rig.pass(15 * time.Second)
	rig.wantEntry("bob", "porch", 2)
	rig.wantEntry("cyd", "porch", noConnection)
	rig.wantEntry("dan", "porch", 4)
	rig.wantHeard(rig.space, "while removals fail")

	rig.rooms.removeErr = nil
	rig.rooms.onRemove = func(room string) {
		if room == "porch" {
			rig.rooms.onRemove = nil
			rig.report("dan", 4, "den")
		}
	}
	rig.pass(15 * time.Second)
	rig.wantEntry("bob", "", 0)
	rig.wantEntry("cyd", "", 0)
	rig.wantEntry("dan", "den", 4)
	got := heard(rig.space)
	if len(got) != 2 {
		t.Errorf("heard %d changes, want bob and cyd leaving: %v", len(got), got)
	}
	rig.pass(15 * time.Second)
	rig.wantHeard(rig.space, "after")
}

// Removing someone from a room they are not listed in waits out the
// gateway noticing a dead socket, or an honest switch reported into one
// would be kicked before the old room's entry goes.
func TestStrayWaitOutlastsADeadSocket(t *testing.T) {
	if strayWait-passJitter <= pingInterval+pingTimeout {
		t.Errorf("strayWait %v is not past a dead socket's %v", strayWait, pingInterval+pingTimeout)
	}
}

// A switch from porch to the hall over a socket that died at 0: the
// reports go nowhere, porch's entry lasts until the gateway notices at
// 40 s, and the hall is then added, never removed from, whichever
// moment the passes land at.
func TestVoiceCheckSwitchOverADeadSocket(t *testing.T) {
	for _, offset := range []time.Duration{100 * time.Millisecond, 5 * time.Second, 10 * time.Second, 14900 * time.Millisecond} {
		rig := newCheckRig(t)
		rig.access.allow("porch", "ada")
		rig.access.allow("hall", "ada")
		rig.report("ada", 1, "porch")
		rig.rooms.put("hall", RoomParticipant{UserID: "ada"}) // switched at 3 s
		at := 3*time.Second + offset
		rig.pass(at)
		cleared := false
		for at < 100*time.Second {
			at += 15 * time.Second
			if !cleared && at >= pingInterval+pingTimeout {
				cleared = true
				rig.voice.clearOwnedBy("ada", 1)
				heard(rig.space)
			}
			rig.pass(15 * time.Second)
		}
		if got := rig.rooms.removals(); len(got) != 0 {
			t.Errorf("first pass at %v: removed %v, want nobody", 3*time.Second+offset, got)
		}
		rig.wantEntry("ada", "hall", noConnection)
		rig.wantHeard(rig.space, "the space", "ada in hall")
	}
}

// After an unreported move, LiveKit can keep the old room's ghost a while.
// Gone within strayWait, it leaves them listed in the new room, never
// removed from it.
func TestVoiceCheckGhostAfterAMove(t *testing.T) {
	for _, ghost := range []time.Duration{30 * time.Second, 45 * time.Second} {
		rig := newCheckRig(t)
		rig.access.allow("porch", "ada")
		rig.access.allow("hall", "ada")
		rig.rooms.put("porch", RoomParticipant{UserID: "ada"})
		rig.pass(0)
		rig.pass(30 * time.Second)
		rig.wantEntry("ada", "porch", noConnection)
		rig.rooms.put("hall", RoomParticipant{UserID: "ada"}) // moved; porch lingers
		for gone := time.Duration(0); gone <= 75*time.Second; gone += 15 * time.Second {
			if gone >= ghost {
				rig.rooms.put("porch")
			}
			rig.pass(15 * time.Second)
		}
		if got := rig.rooms.removals(); len(got) != 0 {
			t.Errorf("ghost of %v: removed %v, want nobody", ghost, got)
		}
		rig.wantEntry("ada", "hall", noConnection)
	}
}
