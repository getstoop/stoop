package voice

import (
	"context"
	"net/http"
	"reflect"
	"testing"
	"time"
)

// Answers as LiveKit 1.13.6 gave them, trimmed: snake_case names, enums by
// name, and a room with nobody in it still listed.
const (
	listRoomsReply = `{"rooms":[
		{"sid":"RM_tzpuVRbKfWCq","name":"chan-empty","empty_timeout":300,"departure_timeout":20,"max_participants":0,"creation_time":"1797368402","num_participants":0,"num_publishers":0,"active_recording":false,"version":null},
		{"sid":"RM_reya5Lg68vS4","name":"chan-1","empty_timeout":300,"departure_timeout":20,"max_participants":0,"creation_time":"1797368744","num_participants":2,"num_publishers":1,"active_recording":false,"version":null},
		{"sid":"RM_omitsZeroes","name":"chan-zeroes-omitted"}]}`
	listParticipantsReply = `{"participants":[
		{"sid":"PA_uLuQjMJCJhrz","identity":"user-1","state":"ACTIVE","tracks":[
			{"sid":"TR_AMpnxL2Tp3MKUP","type":"AUDIO","name":"","muted":false,"source":"MICROPHONE","mime_type":"audio/red","encryption":"NONE","stream":"camera","audio_features":["TF_AUTO_GAIN_CONTROL"]},
			{"sid":"TR_VCth7M5oWBDZkm","type":"VIDEO","name":"","muted":false,"width":1280,"height":720,"simulcast":true,"source":"CAMERA","layers":[{"quality":"LOW","width":320,"height":180}]}],
		 "metadata":"","joined_at":"1797368744","name":"Ada","version":7,"permission":{"can_subscribe":true,"can_publish":true},"is_publisher":true,"kind":"STANDARD","disconnect_reason":"UNKNOWN_REASON"},
		{"sid":"PA_muted","identity":"user-2","state":"ACTIVE","tracks":[
			{"sid":"TR_mic","type":"AUDIO","muted":true,"source":"MICROPHONE"},
			{"sid":"TR_screen","type":"VIDEO","source":"SCREEN_SHARE"},
			{"sid":"TR_screen_audio","type":"AUDIO","source":"SCREEN_SHARE_AUDIO"}]},
		{"sid":"PA_listening","identity":"user-3","state":"ACTIVE","tracks":[]},
		{"sid":"PA_camera_off","identity":"user-4","tracks":[{"type":"VIDEO","muted":true,"source":"CAMERA"}]}]}`
)

func TestOccupiedRooms(t *testing.T) {
	stub := &stubLiveKit{status: http.StatusOK, reply: listRoomsReply}
	srv := stub.server(t, "devsecret")
	defer srv.Close()

	names, err := roomService(t, srv.URL).OccupiedRooms(context.Background())
	if err != nil {
		t.Fatalf("list rooms: %v", err)
	}
	if want := []string{"chan-1"}; !reflect.DeepEqual(names, want) {
		t.Errorf("occupied rooms = %v, want %v", names, want)
	}
	if stub.method != "ListRooms" {
		t.Errorf("method = %q", stub.method)
	}
	// roomList, which LiveKit refuses ListRooms without, and nothing else.
	if g := stub.claims.Video; !g.RoomList || g.RoomAdmin || g.RoomJoin || g.RoomCreate {
		t.Errorf("grant = %+v", g)
	}
}

func TestRoomParticipants(t *testing.T) {
	stub := &stubLiveKit{status: http.StatusOK, reply: listParticipantsReply}
	srv := stub.server(t, "devsecret")
	defer srv.Close()

	people, err := roomService(t, srv.URL).RoomParticipants(context.Background(), "chan-1")
	if err != nil {
		t.Fatalf("list participants: %v", err)
	}
	want := []Participant{
		{Identity: "user-1", Camera: true},
		{Identity: "user-2", Muted: true, ScreenSharing: true},
		{Identity: "user-3", Muted: true},
		{Identity: "user-4", Muted: true},
	}
	if !reflect.DeepEqual(people, want) {
		t.Errorf("participants = %+v, want %+v", people, want)
	}
	if stub.method != "ListParticipants" || stub.body["room"] != "chan-1" {
		t.Errorf("method = %q, body = %v", stub.method, stub.body)
	}
	// roomAdmin on that room: LiveKit refuses ListParticipants without the room.
	if g := stub.claims.Video; !g.RoomAdmin || g.Room != "chan-1" || g.RoomList || g.RoomJoin {
		t.Errorf("grant = %+v", g)
	}
}

// LiveKit answers an empty list for a room that is gone; one that can't
// answer must not read as empty.
func TestRoomListingsReportFailures(t *testing.T) {
	stub := &stubLiveKit{status: http.StatusServiceUnavailable, reply: `{"code":"unavailable","msg":"down"}`}
	srv := stub.server(t, "devsecret")
	defer srv.Close()

	svc := roomService(t, srv.URL)
	if _, err := svc.OccupiedRooms(context.Background()); err == nil {
		t.Error("list rooms: want an error")
	}
	if _, err := svc.RoomParticipants(context.Background(), "chan-1"); err == nil {
		t.Error("list participants: want an error")
	}
	stub.status, stub.reply = http.StatusOK, `{"rooms":`
	if _, err := svc.OccupiedRooms(context.Background()); err == nil {
		t.Error("a cut-off answer: want an error")
	}
}

// The check removes on its own schedule: one call, nothing repeated.
func TestRemoveParticipantOnceDoesNotRepeat(t *testing.T) {
	stub := &stubLiveKit{seen: make(chan struct{}, 4)}
	srv := stub.server(t, "devsecret")
	defer srv.Close()

	svc := roomService(t, srv.URL)
	svc.repeatDelay = time.Millisecond
	if err := svc.RemoveParticipantOnce(context.Background(), "chan-1", "user-1"); err != nil {
		t.Fatalf("remove: %v", err)
	}
	stub.waitForCall(t, "the removal")
	if stub.method != "RemoveParticipant" || stub.body["room"] != "chan-1" || stub.body["identity"] != "user-1" {
		t.Errorf("method = %q, body = %v", stub.method, stub.body)
	}
	svc.repeats.Wait()
	if extra := len(stub.seen); extra != 0 {
		t.Errorf("the sidecar saw %d more calls, want none", extra)
	}
}
