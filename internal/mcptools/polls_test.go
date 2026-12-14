package mcptools

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

type pollChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	sent *received[*chatv1.CreatePollRequest]
	err  error
}

func (fake pollChat) CreatePoll(_ context.Context, req *connect.Request[chatv1.CreatePollRequest]) (*connect.Response[chatv1.CreatePollResponse], error) {
	fake.sent.add(req.Msg)
	if fake.err != nil {
		return nil, fake.err
	}
	options := make([]*chatv1.PollOption, 0, len(req.Msg.GetOptions()))
	for index, text := range req.Msg.GetOptions() {
		options = append(options, &chatv1.PollOption{Id: int32(index + 1), Text: text})
	}
	return connect.NewResponse(&chatv1.CreatePollResponse{Message: &chatv1.Message{
		Id:        "p9",
		ChannelId: req.Msg.GetChannelId(),
		Content:   req.Msg.GetQuestion(),
		Event: &chatv1.SystemEvent{Kind: &chatv1.SystemEvent_Poll{Poll: &chatv1.Poll{
			Question: req.Msg.GetQuestion(),
			Options:  options,
			Multiple: req.Msg.GetMultiple(),
		}}},
	}}), nil
}

func newPollChat() pollChat {
	return pollChat{sent: &received[*chatv1.CreatePollRequest]{}}
}

func TestCreatePoll(t *testing.T) {
	fake := newPollChat()
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "create_poll", map[string]any{
		"channel_id": "c1", "question": "Which night?", "options": []string{"Friday", "Saturday"},
	}), `Poll posted.
Id: p9
Channel: c1
Question: Which night?
Choices: one choice
Option 1: Friday
Option 2: Saturday`)

	want := &chatv1.CreatePollRequest{ChannelId: "c1", Question: "Which night?", Options: []string{"Friday", "Saturday"}}
	if got := fake.sent.only(t); !proto.Equal(got, want) {
		t.Errorf("sent %v, want %v", got, want)
	}
}

func TestCreatePollMultiple(t *testing.T) {
	fake := newPollChat()
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "create_poll", map[string]any{
		"channel_id": "c1", "question": "Toppings?", "options": []string{"Basil", "Olives", "Onion"}, "multiple": true,
	}), `Poll posted.
Id: p9
Channel: c1
Question: Toppings?
Choices: several choices
Option 1: Basil
Option 2: Olives
Option 3: Onion`)

	want := &chatv1.CreatePollRequest{ChannelId: "c1", Question: "Toppings?", Options: []string{"Basil", "Olives", "Onion"}, Multiple: true}
	if got := fake.sent.only(t); !proto.Equal(got, want) {
		t.Errorf("sent %v, want %v", got, want)
	}
}

func TestCreatePollRefusesEmptyInput(t *testing.T) {
	fake := newPollChat()
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
	tooFew := `options needs at least two non-empty choices, such as ["Friday", "Saturday"].`
	cases := []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"channel_id": "", "question": "Q?", "options": []string{"A", "B"}},
			"channel_id is required: take it from list_channels, list_direct_messages or open_direct_message."},
		{map[string]any{"channel_id": "c1", "question": "  ", "options": []string{"A", "B"}}, "question is empty: write the poll's question."},
		{map[string]any{"channel_id": "c1", "question": "Q?", "options": []string{}}, tooFew},
		{map[string]any{"channel_id": "c1", "question": "Q?", "options": []string{"A"}}, tooFew},
		{map[string]any{"channel_id": "c1", "question": "Q?", "options": []string{"A", " ", ""}}, tooFew},
	}
	for _, tc := range cases {
		if got := tools.call(t, "create_poll", tc.args); !got.IsError || got.Text != tc.want {
			t.Errorf("%v: got %+v, want error %q", tc.args, got, tc.want)
		}
	}
	if sent := fake.sent.all(); len(sent) != 0 {
		t.Errorf("sent %v, want nothing", sent)
	}
}

func TestCreatePollServerRefusals(t *testing.T) {
	cases := []struct {
		err  error
		want string
	}{
		{connect.NewError(connect.CodePermissionDenied, errors.New("only admins can post in this channel")),
			"Permission denied: only admins can post in this channel."},
		{connect.NewError(connect.CodeInvalidArgument, errors.New("a poll can't have the same option twice: a")),
			"The Stoop server refused the call: a poll can't have the same option twice: a."},
	}
	for _, tc := range cases {
		fake := pollChat{sent: &received[*chatv1.CreatePollRequest]{}, err: tc.err}
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
		got := tools.call(t, "create_poll", map[string]any{"channel_id": "c1", "question": "Q?", "options": []string{"A", "a"}})
		if !got.IsError || got.Text != tc.want {
			t.Errorf("got %+v, want error %q", got, tc.want)
		}
		fake.sent.only(t)
	}
}

type emptyPollChat struct {
	chatv1connect.UnimplementedChatServiceHandler
}

func (emptyPollChat) CreatePoll(context.Context, *connect.Request[chatv1.CreatePollRequest]) (*connect.Response[chatv1.CreatePollResponse], error) {
	return connect.NewResponse(&chatv1.CreatePollResponse{}), nil
}

func TestCreatePollWithoutMessageBack(t *testing.T) {
	tools := startHarness(t, fakes{Chat: emptyPollChat{}}, Options{Write: true})
	wantText(t, tools.call(t, "create_poll", map[string]any{"channel_id": "c1", "question": "Q?", "options": []string{"A", "B"}}),
		`Poll posted.
The server sent no details: read the channel to see it.`)
}

func TestCreatePollUncertain(t *testing.T) {
	for _, err := range []error{
		connect.NewError(connect.CodeDeadlineExceeded, errors.New("timed out")),
		connect.NewError(connect.CodeUnavailable, errors.New("connection reset")),
	} {
		fake := pollChat{sent: &received[*chatv1.CreatePollRequest]{}, err: err}
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
		got := tools.call(t, "create_poll", map[string]any{"channel_id": "c1", "question": "Q?", "options": []string{"A", "B"}})
		want := describeAPIError(err) + " The poll may or may not have been posted: read the channel " +
			"(read_channel with this channel_id) to check before trying again."
		if !got.IsError || got.Text != want {
			t.Errorf("got %+v, want error %q", got, want)
		}
		fake.sent.only(t)
	}
}
