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

type reminderChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	sent *received[*chatv1.CreateReminderRequest]
	err  error
}

func (fake reminderChat) CreateReminder(_ context.Context, req *connect.Request[chatv1.CreateReminderRequest]) (*connect.Response[chatv1.CreateReminderResponse], error) {
	fake.sent.add(req.Msg)
	if fake.err != nil {
		return nil, fake.err
	}
	return connect.NewResponse(&chatv1.CreateReminderResponse{
		Id:       "r7",
		RemindAt: timestamppb.New(time.Date(2026, 12, 2, 14, 0, 0, 0, time.UTC)),
	}), nil
}

func newReminderChat() reminderChat {
	return reminderChat{sent: &received[*chatv1.CreateReminderRequest]{}}
}

func TestCreateReminder(t *testing.T) {
	for _, localTime := range []string{"2026-12-02T09:00", "2026-12-02T09:00:30"} {
		fake := newReminderChat()
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

		wantText(t, tools.call(t, "create_reminder", map[string]any{
			"channel_id": "c1", "text": "Bins out <@u:u2:casey>", "local_time": localTime, "time_zone": "America/New_York",
		}), `Reminder set.
Id: r7
Channel: c1
Posts at: 2026-12-02T14:00:00Z
Local time: `+localTime+` America/New_York`)

		want := &chatv1.CreateReminderRequest{
			ChannelId: "c1", Text: "Bins out <@u:u2:casey>", LocalTime: localTime, TimeZone: "America/New_York",
		}
		if got := fake.sent.only(t); !proto.Equal(got, want) {
			t.Errorf("sent %v, want %v", got, want)
		}
	}
}

func TestCreateReminderRefusesBadInput(t *testing.T) {
	fake := newReminderChat()
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
	badTime := "local_time must be a date and time with no offset, such as 2026-12-02T09:00 or 2026-12-02T09:00:00."
	args := func(localTime, zone string) map[string]any {
		return map[string]any{"channel_id": "c1", "text": "Bins out", "local_time": localTime, "time_zone": zone}
	}
	cases := []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"channel_id": "", "text": "Bins out", "local_time": "2026-12-02T09:00", "time_zone": "Europe/Paris"},
			"channel_id is required: take it from list_channels, list_direct_messages or open_direct_message."},
		{map[string]any{"channel_id": "c1", "text": " ", "local_time": "2026-12-02T09:00", "time_zone": "Europe/Paris"},
			"text is empty: write what the reminder should say."},
		{args("", "Europe/Paris"), badTime},
		{args("2026-12-02 09:00", "Europe/Paris"), badTime},
		{args("2026-12-02T9:00", "Europe/Paris"), badTime},
		{args("2026-12-02T09:00Z", "Europe/Paris"), badTime},
		{args("2026-12-02T09:00:00-05:00", "Europe/Paris"), badTime},
		{args("2026-02-30T09:00", "Europe/Paris"), badTime},
		{args("2026-12-02T24:00", "Europe/Paris"), badTime},
		{args("tomorrow at 9", "Europe/Paris"), badTime},
		{args("2026-12-02T09:00", " "),
			"time_zone is required: the IANA zone of the person asking, such as America/New_York. Ask them if you do not know it."},
	}
	for _, tc := range cases {
		if got := tools.call(t, "create_reminder", tc.args); !got.IsError || got.Text != tc.want {
			t.Errorf("%v: got %+v, want error %q", tc.args, got, tc.want)
		}
	}
	if sent := fake.sent.all(); len(sent) != 0 {
		t.Errorf("sent %v, want nothing", sent)
	}
}

func TestCreateReminderServerRefusals(t *testing.T) {
	cases := []struct {
		err  error
		want string
	}{
		{connect.NewError(connect.CodePermissionDenied, errors.New("only admins can post in this channel")),
			"Permission denied: only admins can post in this channel."},
		{connect.NewError(connect.CodeInvalidArgument, errors.New("a reminder's time must be at least a minute from now")),
			"The Stoop server refused the call: a reminder's time must be at least a minute from now."},
	}
	for _, tc := range cases {
		fake := reminderChat{sent: &received[*chatv1.CreateReminderRequest]{}, err: tc.err}
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
		got := tools.call(t, "create_reminder", map[string]any{
			"channel_id": "c1", "text": "Bins out", "local_time": "2026-12-02T09:00", "time_zone": "America/New_York",
		})
		if !got.IsError || got.Text != tc.want {
			t.Errorf("got %+v, want error %q", got, tc.want)
		}
		fake.sent.only(t)
	}
}

func TestCreateReminderUncertain(t *testing.T) {
	for _, err := range []error{
		connect.NewError(connect.CodeDeadlineExceeded, errors.New("timed out")),
		connect.NewError(connect.CodeUnavailable, errors.New("connection reset")),
	} {
		fake := reminderChat{sent: &received[*chatv1.CreateReminderRequest]{}, err: err}
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
		got := tools.call(t, "create_reminder", map[string]any{
			"channel_id": "c1", "text": "Bins out", "local_time": "2026-12-02T09:00", "time_zone": "America/New_York",
		})
		want := describeAPIError(err) + " The reminder may or may not have been set, and it can't be checked: " +
			"nothing shows a waiting reminder until it is posted. Trying again may set a second one, so tell the person instead."
		if !got.IsError || got.Text != want {
			t.Errorf("got %+v, want error %q", got, want)
		}
		fake.sent.only(t)
	}
}
