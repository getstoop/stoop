package realtime

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"time"
)

// The voice check holds the voice roster to who LiveKit has in its rooms:
// whoever may not be in a room is removed from it, and whoever may but
// has not said so is listed. See docs/architecture/realtime.md → Voice
// state.

const (
	voiceCheckInterval = 15 * time.Second
	// voiceCheckTimeout bounds one pass, under the interval.
	voiceCheckTimeout = 10 * time.Second
	// unlistedWait is how long someone may be in a room with no entry
	// before the check adds one: time for a join's report to land, or for
	// a leave the client reported to reach LiveKit.
	unlistedWait = 30 * time.Second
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
	// unlisted is where, and since when, each person has been seen in a
	// room with no entry.
	unlisted map[string]sighting
	// failing is whether something could not be answered, so a long
	// outage is logged when it starts and when it ends; passFailed is the
	// same for the pass under way.
	failing, passFailed bool
}

type sighting struct {
	room  string
	since time.Time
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
		unlisted: map[string]sighting{},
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
	// unanswered holds the rooms whose people are not known this pass.
	unanswered := map[string]bool{}
	present := map[string][]found{}
	for _, room := range names {
		people, ok := c.checkRoom(ctx, room)
		if !ok {
			unanswered[room] = true
		}
		for _, person := range people {
			present[person.UserID] = append(present[person.UserID], person)
		}
	}
	c.dropGone(unanswered, present)
	c.listUnlisted(now, unanswered, present)
}

// checkRoom removes whoever may not be in room and returns the rest. ok is
// false when who is in it could not be found out; a failed removal leaves
// it answered, and the next pass tries again.
func (c *VoiceCheck) checkRoom(ctx context.Context, room string) (people []found, ok bool) {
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
		c.gateway.publishLeft(participant.UserID, c.gateway.voice.clearInChannel(participant.UserID, room))
		if err := c.rooms.RemoveParticipantOnce(ctx, room, participant.UserID); err != nil {
			c.failed("remove someone from a voice room", err)
			continue
		}
		c.log.Info("voice check: removed someone from a voice room they may not be in",
			"channel_id", room, "user_id", participant.UserID)
	}
	return people, true
}

// dropGone takes off the roster the entries no connection owns whose
// person LiveKit no longer has in that room.
func (c *VoiceCheck) dropGone(unanswered map[string]bool, present map[string][]found) {
	for userID, channel := range c.gateway.voice.unowned() {
		if unanswered[channel] || inRoom(present[userID], channel) != nil {
			continue
		}
		c.gateway.publishLeft(userID, c.gateway.voice.clearUnowned(userID, channel))
	}
}

// listUnlisted adds an entry for whoever has been in a room they may be
// in, with no entry, for unlistedWait, and keeps the ones it added up to
// date.
func (c *VoiceCheck) listUnlisted(now time.Time, unanswered map[string]bool, present map[string][]found) {
	for userID, rooms := range present {
		if entry := c.gateway.voice.entryOf(userID); entry != nil {
			delete(c.unlisted, userID)
			if at := inRoom(rooms, entry.channel); at != nil && entry.conn == noConnection {
				if fresh := c.gateway.voice.refreshUnowned(userID, at.entry()); fresh != nil {
					c.gateway.publishVoice(userID, fresh, true)
				}
			}
			// Listed in one room while LiveKit also has them in another:
			// the roster holds one room per person, so it stays as it is.
			continue
		}
		seen, ok := c.unlisted[userID]
		if ok && unanswered[seen.room] {
			continue
		}
		at := inRoom(rooms, seen.room)
		if !ok || at == nil {
			// In two rooms at once, the same one is chosen every pass.
			first := slices.MinFunc(rooms, func(one, other found) int { return strings.Compare(one.room, other.room) })
			c.unlisted[userID] = sighting{room: first.room, since: now}
			continue
		}
		if now.Sub(seen.since) < unlistedWait-passJitter {
			continue
		}
		if added := c.gateway.voice.addUnowned(userID, at.entry()); added != nil {
			c.log.Info("voice check: listed someone in voice who had not said so",
				"channel_id", at.room, "user_id", userID)
			c.gateway.publishVoice(userID, added, true)
		}
		delete(c.unlisted, userID)
	}
	for userID, seen := range c.unlisted {
		if _, ok := present[userID]; !ok && !unanswered[seen.room] {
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
