package realtime

import (
	"context"
	"log/slog"
	"slices"
	"time"
)

// The voice check holds the voice roster to who LiveKit has in its rooms:
// whoever may not be in a room is removed from it, whoever may but has
// not said so is listed, and whoever is in a room other than the one they
// are listed in is removed from it. See docs/architecture/realtime.md →
// Voice state.

const (
	voiceCheckInterval = 15 * time.Second
	// voiceCheckTimeout bounds one pass, under the interval.
	voiceCheckTimeout = 10 * time.Second
	// unlistedWait is how long someone may be in a room with no entry
	// before the check adds one: time for a join's report to land, or for
	// a leave the client reported to reach LiveKit.
	unlistedWait = 30 * time.Second
	// strayWait is how long someone may be in a room other than the one
	// they are listed in before the check removes them. It must outlast
	// the gateway noticing a dead socket (pingInterval + pingTimeout): a
	// switch reported into one leaves the old room listed until then, and
	// the new room is then added, not removed from.
	strayWait = 60 * time.Second
	// passJitter allows for passes landing not quite an interval apart,
	// so a wait of two intervals is not taken for less and run to three.
	passJitter = time.Second
)

// VoiceCheck is the check and what it remembers between passes.
type VoiceCheck struct {
	gateway *Gateway
	rooms   VoiceRooms
	access  VoiceAccess
	log     *slog.Logger
	now     func() time.Time
	// interval and timeout are voiceCheckInterval and voiceCheckTimeout
	// but in tests.
	interval, timeout time.Duration
	// unlisted is since when each person has been seen in each room they
	// are not listed in: user, then room.
	unlisted map[string]map[string]time.Time
	// failing is whether something could not be answered, so a long
	// outage is logged when it starts and when it ends; passFailed is the
	// same for the pass under way.
	failing, passFailed bool
}

// found is someone in a room they may be in.
type found struct {
	room   string
	access RoomAccess
	RoomParticipant
}

func NewVoiceCheck(gateway *Gateway, rooms VoiceRooms, access VoiceAccess) *VoiceCheck {
	return &VoiceCheck{
		gateway: gateway, rooms: rooms, access: access, log: gateway.log,
		now: time.Now, interval: voiceCheckInterval, timeout: voiceCheckTimeout,
		unlisted: map[string]map[string]time.Time{},
	}
}

// Run makes a pass every interval until ctx ends, one at a time.
func (c *VoiceCheck) Run(ctx context.Context) {
	ticker := time.NewTicker(c.interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			passCtx, cancel := context.WithTimeout(ctx, c.timeout)
			c.pass(passCtx)
			cancel()
		}
	}
}

// pass compares the roster with LiveKit once. Whatever could not be
// answered is left as it is.
func (c *VoiceCheck) pass(ctx context.Context) {
	c.passFailed = false
	defer c.settle()
	now := c.now()
	names, err := c.rooms.OccupiedRooms(ctx)
	if err != nil {
		c.failed("list voice rooms", err)
		return
	}
	// unanswered holds the rooms whose people are not known this pass;
	// stuck, user/room, those LiveKit still has where they may not be.
	unanswered := map[string]bool{}
	stuck := map[string]bool{}
	present := map[string][]found{}
	for _, room := range names {
		people, ok := c.checkRoom(ctx, room, stuck)
		if !ok {
			unanswered[room] = true
		}
		for _, person := range people {
			present[person.UserID] = append(present[person.UserID], person)
		}
	}
	c.dropGone(unanswered, stuck, present)
	for userID, rooms := range present {
		c.settlePerson(ctx, now, userID, rooms, unanswered)
	}
	c.forgetGone(present, unanswered)
}

// checkRoom removes whoever may not be in room and returns the rest. ok is
// false when who is in it could not be found out. A removal that fails is
// noted in stuck, their entry stays, and the next pass tries again.
func (c *VoiceCheck) checkRoom(ctx context.Context, room string, stuck map[string]bool) (people []found, ok bool) {
	participants, err := c.rooms.RoomParticipants(ctx, room)
	if err != nil {
		c.failed("list a voice room's participants", err)
		return nil, false
	}
	if len(participants) == 0 {
		return nil, true
	}
	ids := make([]string, len(participants))
	for i, participant := range participants {
		ids[i] = participant.UserID
	}
	access, err := c.access.VoiceRoomAccess(ctx, room, ids)
	if err != nil {
		c.failed("check who may be in a voice room", err)
		return nil, false
	}
	if !access.Ours {
		return nil, true
	}
	for _, participant := range participants {
		if slices.Contains(access.Allowed, participant.UserID) {
			people = append(people, found{room: room, access: access, RoomParticipant: participant})
			continue
		}
		// Off the roster only once off the call: listed until then. By
		// channel, so a report of another room that landed meanwhile stays.
		if err := c.rooms.RemoveParticipantOnce(ctx, room, participant.UserID); err != nil {
			c.failed("remove someone from a voice room", err)
			stuck[participant.UserID+"/"+room] = true
			continue
		}
		c.gateway.publishLeft(participant.UserID, c.gateway.voice.clearInChannel(participant.UserID, room))
		c.log.Info("voice check: removed someone from a voice room they may not be in",
			"channel_id", room, "user_id", participant.UserID)
	}
	return people, true
}

// dropGone takes off the roster the entries no connection owns whose
// person LiveKit no longer has in that room.
func (c *VoiceCheck) dropGone(unanswered, stuck map[string]bool, present map[string][]found) {
	for userID, channel := range c.gateway.voice.unowned() {
		if unanswered[channel] || stuck[userID+"/"+channel] || inRoom(present[userID], channel) != nil {
			continue
		}
		c.gateway.publishLeft(userID, c.gateway.voice.clearUnowned(userID, channel))
	}
}

// settlePerson holds someone LiveKit has in rooms they may be in to one
// room: the one they are listed in, or, once they have been unlisted in
// a room for unlistedWait, that room, added for them. Every other room
// they have been in for strayWait removes them.
func (c *VoiceCheck) settlePerson(ctx context.Context, now time.Time, userID string, rooms []found, unanswered map[string]bool) {
	listed, known := c.listedRoom(userID, rooms, unanswered)
	if !known {
		return
	}
	waits := c.waits(now, userID, rooms, listed)
	if listed == "" {
		listed = c.addRipe(now, userID, rooms, waits)
		if listed == "" {
			return
		}
	}
	for room, since := range waits {
		// Only a room that answered this pass with them in it.
		if room == listed || inRoom(rooms, room) == nil || now.Sub(since) < strayWait-passJitter {
			continue
		}
		// A report that landed meanwhile, of a move or a leave, wins.
		if entry := c.gateway.voice.entryOf(userID); entry == nil || entry.channel != listed {
			return
		}
		if err := c.rooms.RemoveParticipantOnce(ctx, room, userID); err != nil {
			c.failed("remove someone from a second voice room", err)
			continue
		}
		delete(waits, room)
		c.log.Info("voice check: removed someone from a voice room they are not listed in",
			"channel_id", room, "user_id", userID, "listed_in", listed)
	}
}

// listedRoom is the room userID is listed in: a report's, wherever
// LiveKit has them, or one the check added while LiveKit still has them
// there, whose tracks it refreshes. "" when there is none; known is
// false when the room the check added could not be answered.
func (c *VoiceCheck) listedRoom(userID string, rooms []found, unanswered map[string]bool) (room string, known bool) {
	entry := c.gateway.voice.entryOf(userID)
	switch {
	case entry == nil:
		// Unlisted in a room that can't answer, which might be the one to
		// add: wait for it.
		for room := range c.unlisted[userID] {
			if unanswered[room] {
				return "", false
			}
		}
		return "", true
	case entry.conn != noConnection:
		return entry.channel, true
	}
	at := inRoom(rooms, entry.channel)
	if at == nil {
		// Not seen there this pass: the room could not be answered, or they
		// may not be in it and their removal failed. Otherwise dropGone
		// would have taken the entry.
		return "", false
	}
	if fresh := c.gateway.voice.refreshUnowned(userID, at.entry()); fresh != nil {
		c.gateway.publishVoice(userID, fresh, true)
	}
	return entry.channel, true
}

// waits starts the wait in each room userID is in but not listed in, and
// ends it in the one they are listed in. It returns their waits.
func (c *VoiceCheck) waits(now time.Time, userID string, rooms []found, listed string) map[string]time.Time {
	waits := c.unlisted[userID]
	if waits == nil {
		waits = map[string]time.Time{}
		c.unlisted[userID] = waits
	}
	delete(waits, listed)
	for _, at := range rooms {
		if _, ok := waits[at.room]; !ok && at.room != listed {
			waits[at.room] = now
		}
	}
	return waits
}

// addRipe lists userID in the first by name of the rooms they have waited
// unlistedWait in; "" when there is none or a report landed first.
func (c *VoiceCheck) addRipe(now time.Time, userID string, rooms []found, waits map[string]time.Time) string {
	var pick *found
	for i := range rooms {
		at := &rooms[i]
		since, ok := waits[at.room]
		if !ok || now.Sub(since) < unlistedWait-passJitter {
			continue
		}
		if pick == nil || at.room < pick.room {
			pick = at
		}
	}
	if pick == nil {
		return ""
	}
	added := c.gateway.voice.addUnowned(userID, pick.entry())
	if added == nil {
		return ""
	}
	c.log.Info("voice check: listed someone in voice who had not said so",
		"channel_id", pick.room, "user_id", userID)
	c.gateway.publishVoice(userID, added, true)
	delete(waits, pick.room)
	return pick.room
}

// forgetGone ends the waits in rooms that answered without the person in
// them.
func (c *VoiceCheck) forgetGone(present map[string][]found, unanswered map[string]bool) {
	for userID, waits := range c.unlisted {
		for room := range waits {
			if !unanswered[room] && inRoom(present[userID], room) == nil {
				delete(waits, room)
			}
		}
		if len(waits) == 0 {
			delete(c.unlisted, userID)
		}
	}
}

// failed logs the first failure of a run of them.
func (c *VoiceCheck) failed(what string, err error) {
	c.passFailed = true
	if !c.failing {
		c.failing = true
		c.log.Warn("voice check: could not "+what+"; nothing is changed for what it can't answer until it can", "err", err)
	}
}

// settle logs the end of a run of failures.
func (c *VoiceCheck) settle() {
	if c.failing && !c.passFailed {
		c.failing = false
		c.log.Info("voice check: LiveKit and the database answer again")
	}
}

func (person found) entry() voiceEntry {
	return voiceEntry{
		spaceID: person.access.SpaceID, channel: person.room, private: person.access.Private,
		muted: person.Muted, camera: person.Camera, screen: person.ScreenSharing,
	}
}

func inRoom(rooms []found, room string) *found {
	for i := range rooms {
		if rooms[i].room == room {
			return &rooms[i]
		}
	}
	return nil
}
