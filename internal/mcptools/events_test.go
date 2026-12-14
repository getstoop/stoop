package mcptools

import (
	"context"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

type eventChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	sent *received[*chatv1.CreateEventRequest]
	err  error
}

func (fake eventChat) CreateEvent(_ context.Context, req *connect.Request[chatv1.CreateEventRequest]) (*connect.Response[chatv1.CreateEventResponse], error) {
	fake.sent.add(req.Msg)
	if fake.err != nil {
		return nil, fake.err
	}
	return connect.NewResponse(&chatv1.CreateEventResponse{Message: &chatv1.Message{
		Id:        "e9",
		ChannelId: req.Msg.GetChannelId(),
		Content:   req.Msg.GetTitle(),
		Event: &chatv1.SystemEvent{Kind: &chatv1.SystemEvent_ScheduledEvent{ScheduledEvent: &chatv1.ScheduledEvent{
			Title:    req.Msg.GetTitle(),
			Details:  req.Msg.GetDetails(),
			StartsAt: req.Msg.GetStartsAt(),
			EndsAt:   req.Msg.GetEndsAt(),
			Place:    req.Msg.GetPlace(),
		}}},
	}}), nil
}

func newEventChat() eventChat {
	return eventChat{sent: &received[*chatv1.CreateEventRequest]{}}
}

func stamp(year int, month time.Month, day, hour, minute int) *timestamppb.Timestamp {
	return timestamppb.New(time.Date(year, month, day, hour, minute, 0, 0, time.UTC))
}

func TestCreateEvent(t *testing.T) {
	fake := newEventChat()
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "create_event", map[string]any{
		"channel_id": "c1", "title": "Street clean-up", "details": "Bring gloves.\nBags provided.",
		"starts_at": "2026-12-19T14:00:00-05:00", "ends_at": "2026-12-19T16:30:00-05:00", "address": "Corner of Elm and 3rd",
	}), `Event posted.
Id: e9
Channel: c1
Title: Street clean-up
Starts: 2026-12-19T19:00:00Z
Ends: 2026-12-19T21:30:00Z
Place: Corner of Elm and 3rd`)

	want := &chatv1.CreateEventRequest{
		ChannelId: "c1", Title: "Street clean-up", Details: "Bring gloves.\nBags provided.",
		StartsAt: stamp(2026, 12, 19, 19, 0), EndsAt: stamp(2026, 12, 19, 21, 30),
		Place: &chatv1.EventPlace{Kind: &chatv1.EventPlace_Address{Address: "Corner of Elm and 3rd"}},
	}
	if got := fake.sent.only(t); !proto.Equal(got, want) {
		t.Errorf("sent %v, want %v", got, want)
	}
}

func TestCreateEventPlaces(t *testing.T) {
	cases := []struct {
		args  map[string]any
		place *chatv1.EventPlace
		shown string
	}{
		{map[string]any{"link": "https://example.net/meet"},
			&chatv1.EventPlace{Kind: &chatv1.EventPlace_Link{Link: "https://example.net/meet"}}, "https://example.net/meet"},
		{map[string]any{"voice_channel_id": "v1"},
			&chatv1.EventPlace{Kind: &chatv1.EventPlace_VoiceChannelId{VoiceChannelId: "v1"}}, "voice channel v1"},
	}
	for _, tc := range cases {
		fake := newEventChat()
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
		args := map[string]any{"channel_id": "c1", "title": "Game night", "starts_at": "2026-12-19T20:00:00Z"}
		for key, value := range tc.args {
			args[key] = value
		}
		wantText(t, tools.call(t, "create_event", args), `Event posted.
Id: e9
Channel: c1
Title: Game night
Starts: 2026-12-19T20:00:00Z
Place: `+tc.shown)

		want := &chatv1.CreateEventRequest{ChannelId: "c1", Title: "Game night", StartsAt: stamp(2026, 12, 19, 20, 0), Place: tc.place}
		if got := fake.sent.only(t); !proto.Equal(got, want) {
			t.Errorf("sent %v, want %v", got, want)
		}
	}
}

func TestCreateEventRefusesBadInput(t *testing.T) {
	fake := newEventChat()
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
	badStart := "starts_at must be RFC 3339 with an offset, such as 2026-12-19T14:00:00-05:00."
	badEnd := "ends_at must be RFC 3339 with an offset, such as 2026-12-19T16:00:00-05:00, or left out."
	onePlace := "Give exactly one place: address (in person), link (online) or voice_channel_id (a voice channel from list_channels)."
	args := func(changes map[string]any) map[string]any {
		out := map[string]any{"channel_id": "c1", "title": "Game night", "starts_at": "2026-12-19T20:00:00-05:00", "address": "The hall"}
		for key, value := range changes {
			out[key] = value
		}
		return out
	}
	cases := []struct {
		args map[string]any
		want string
	}{
		{args(map[string]any{"channel_id": ""}), "channel_id is required: take a text channel's id from list_channels."},
		{args(map[string]any{"title": "  "}), "title is empty: write the event's title."},
		{args(map[string]any{"starts_at": ""}), badStart},
		{args(map[string]any{"starts_at": "2026-12-19T20:00:00"}), badStart},
		{args(map[string]any{"starts_at": "2026-12-19T20:00-05:00"}), badStart},
		{args(map[string]any{"starts_at": "2026-12-19"}), badStart},
		{args(map[string]any{"ends_at": "2026-12-19T22:00:00"}), badEnd},
		{args(map[string]any{"address": ""}), onePlace},
		{args(map[string]any{"address": " "}), onePlace},
		{args(map[string]any{"link": "https://example.net/meet"}), onePlace},
		{args(map[string]any{"address": "", "link": "https://example.net/meet", "voice_channel_id": "v1"}), onePlace},
	}
	for _, tc := range cases {
		if got := tools.call(t, "create_event", tc.args); !got.IsError || got.Text != tc.want {
			t.Errorf("%v: got %+v, want error %q", tc.args, got, tc.want)
		}
	}
	if sent := fake.sent.all(); len(sent) != 0 {
		t.Errorf("sent %v, want nothing", sent)
	}
}

// An end before the start is the server's to refuse.
func TestCreateEventServerRefusals(t *testing.T) {
	cases := []struct {
		err  error
		want string
	}{
		{connect.NewError(connect.CodePermissionDenied, errors.New("only admins can post in this channel")),
			"Permission denied: only admins can post in this channel."},
		{connect.NewError(connect.CodeInvalidArgument, errors.New("an event must end after it starts")),
			"The Stoop server refused the call: an event must end after it starts."},
		{connect.NewError(connect.CodeFailedPrecondition, errors.New("an event can only be created in a space's text channel")),
			"The Stoop server refused the call: an event can only be created in a space's text channel."},
	}
	for _, tc := range cases {
		fake := eventChat{sent: &received[*chatv1.CreateEventRequest]{}, err: tc.err}
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
		got := tools.call(t, "create_event", map[string]any{
			"channel_id": "c1", "title": "Game night", "address": "The hall",
			"starts_at": "2026-12-19T20:00:00-05:00", "ends_at": "2026-12-19T19:00:00-05:00",
		})
		if !got.IsError || got.Text != tc.want {
			t.Errorf("got %+v, want error %q", got, tc.want)
		}
		want := &chatv1.CreateEventRequest{
			ChannelId: "c1", Title: "Game night", StartsAt: stamp(2026, 12, 20, 1, 0), EndsAt: stamp(2026, 12, 20, 0, 0),
			Place: &chatv1.EventPlace{Kind: &chatv1.EventPlace_Address{Address: "The hall"}},
		}
		if sent := fake.sent.only(t); !proto.Equal(sent, want) {
			t.Errorf("sent %v, want %v", sent, want)
		}
	}
}

func TestCreateEventLowerCaseInstant(t *testing.T) {
	fake := newEventChat()
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
	got := tools.call(t, "create_event", map[string]any{
		"channel_id": "c1", "title": "Game night", "address": "The hall",
		"starts_at": "2026-12-19t20:00:00z", "ends_at": "2026-12-19t22:00:00-05:00",
	})
	if got.IsError {
		t.Fatalf("got error %q", got.Text)
	}
	sent := fake.sent.only(t)
	if want := stamp(2026, 12, 19, 20, 0); !proto.Equal(sent.GetStartsAt(), want) {
		t.Errorf("starts_at %v, want %v", sent.GetStartsAt(), want)
	}
	if want := stamp(2026, 12, 20, 3, 0); !proto.Equal(sent.GetEndsAt(), want) {
		t.Errorf("ends_at %v, want %v", sent.GetEndsAt(), want)
	}
}

func TestCreateEventTrimsPlace(t *testing.T) {
	cases := []struct {
		args  map[string]any
		place *chatv1.EventPlace
	}{
		{map[string]any{"address": "  The hall \n"},
			&chatv1.EventPlace{Kind: &chatv1.EventPlace_Address{Address: "The hall"}}},
		{map[string]any{"link": " https://example.net/meet "},
			&chatv1.EventPlace{Kind: &chatv1.EventPlace_Link{Link: "https://example.net/meet"}}},
		{map[string]any{"voice_channel_id": " v1 ", "address": " "},
			&chatv1.EventPlace{Kind: &chatv1.EventPlace_VoiceChannelId{VoiceChannelId: "v1"}}},
	}
	for _, tc := range cases {
		fake := newEventChat()
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
		args := map[string]any{"channel_id": "c1", "title": "Game night", "starts_at": "2026-12-19T20:00:00Z"}
		for key, value := range tc.args {
			args[key] = value
		}
		if got := tools.call(t, "create_event", args); got.IsError {
			t.Fatalf("%v: got error %q", tc.args, got.Text)
		}
		if sent := fake.sent.only(t); !proto.Equal(sent.GetPlace(), tc.place) {
			t.Errorf("%v: place %v, want %v", tc.args, sent.GetPlace(), tc.place)
		}
	}
}

func TestCreateEventUncertain(t *testing.T) {
	for _, err := range []error{
		connect.NewError(connect.CodeDeadlineExceeded, errors.New("timed out")),
		connect.NewError(connect.CodeUnavailable, errors.New("connection reset")),
	} {
		fake := eventChat{sent: &received[*chatv1.CreateEventRequest]{}, err: err}
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
		got := tools.call(t, "create_event", map[string]any{
			"channel_id": "c1", "title": "Game night", "address": "The hall", "starts_at": "2026-12-19T20:00:00Z",
		})
		want := describeAPIError(err) + " The event may or may not have been posted: read the channel " +
			"(read_channel with this channel_id) to check before trying again."
		if !got.IsError || got.Text != want {
			t.Errorf("got %+v, want error %q", got, want)
		}
		fake.sent.only(t)
	}
}
