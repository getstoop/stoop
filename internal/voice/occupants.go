package voice

import (
	"context"
	"errors"
)

// Who LiveKit has in its rooms, for the gateway's check of its voice
// roster. See docs/architecture/voice.md → Presence in a voice channel.

var errNoRooms = errors.New("livekit url is unusable for room management")

// Participant is someone LiveKit has in a room, and what they publish.
type Participant struct {
	Identity string
	// Muted: no microphone track, or a muted one.
	Muted         bool
	Camera        bool
	ScreenSharing bool
}

// Twirp's JSON for the fields read here: snake_case names, enums by name.
type listRoomsAnswer struct {
	Rooms []struct {
		Name            string `json:"name"`
		NumParticipants int    `json:"num_participants"`
	} `json:"rooms"`
}

type listParticipantsAnswer struct {
	Participants []struct {
		Identity string `json:"identity"`
		Tracks   []struct {
			Source string `json:"source"`
			Muted  bool   `json:"muted"`
		} `json:"tracks"`
	} `json:"participants"`
}

// OccupiedRooms names the rooms LiveKit has anyone in.
func (s *Service) OccupiedRooms(ctx context.Context) ([]string, error) {
	if s.rooms == nil {
		return nil, errNoRooms
	}
	var answer listRoomsAnswer
	err := s.rooms.call(ctx, roomCall{
		method: "ListRooms",
		grant:  videoGrant{RoomList: true},
		body:   map[string]string{},
	}, &answer)
	if err != nil {
		return nil, err
	}
	var names []string
	for _, room := range answer.Rooms {
		if room.NumParticipants > 0 {
			names = append(names, room.Name)
		}
	}
	return names, nil
}

// RoomParticipants lists who LiveKit has in one room; none for a room
// that is gone.
func (s *Service) RoomParticipants(ctx context.Context, room string) ([]Participant, error) {
	if s.rooms == nil {
		return nil, errNoRooms
	}
	var answer listParticipantsAnswer
	err := s.rooms.call(ctx, roomCall{
		method: "ListParticipants",
		grant:  videoGrant{Room: room, RoomAdmin: true},
		body:   map[string]string{"room": room},
	}, &answer)
	if err != nil {
		return nil, err
	}
	out := make([]Participant, len(answer.Participants))
	for i, listed := range answer.Participants {
		out[i] = Participant{Identity: listed.Identity, Muted: true}
		for _, track := range listed.Tracks {
			switch track.Source {
			case "MICROPHONE":
				out[i].Muted = out[i].Muted && track.Muted
			case "CAMERA":
				out[i].Camera = out[i].Camera || !track.Muted
			case "SCREEN_SHARE":
				out[i].ScreenSharing = out[i].ScreenSharing || !track.Muted
			}
		}
	}
	return out, nil
}

// RemoveParticipantOnce disconnects one person from one room, with no
// repeat: the caller asks again on its own schedule.
func (s *Service) RemoveParticipantOnce(ctx context.Context, room, identity string) error {
	if s.rooms == nil {
		return errNoRooms
	}
	return s.rooms.call(ctx, removeCall(room, identity), nil)
}
