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

type sendChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	sent *received[*chatv1.SendMessageRequest]
	err  error
}

func (fake sendChat) SendMessage(_ context.Context, req *connect.Request[chatv1.SendMessageRequest]) (*connect.Response[chatv1.SendMessageResponse], error) {
	fake.sent.add(req.Msg)
	if fake.err != nil {
		return nil, fake.err
	}
	return connect.NewResponse(&chatv1.SendMessageResponse{Message: &chatv1.Message{
		Id:           "m9",
		ChannelId:    req.Msg.GetChannelId(),
		Content:      req.Msg.GetContent(),
		ThreadRootId: req.Msg.GetThreadRootId(),
		CreatedAt:    timestamppb.New(time.Date(2026, 12, 12, 9, 30, 0, 0, time.UTC)),
	}}), nil
}

func TestSendMessage(t *testing.T) {
	fake := sendChat{sent: &received[*chatv1.SendMessageRequest]{}}
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "send_message", map[string]any{"channel_id": "c1", "text": "Hello <@u:u2:casey>"}), `Message sent.
Id: m9
Channel: c1
Sent at: 2026-12-12T09:30:00Z`)

	want := &chatv1.SendMessageRequest{ChannelId: "c1", Content: "Hello <@u:u2:casey>"}
	if got := fake.sent.only(t); !proto.Equal(got, want) {
		t.Errorf("sent %v, want %v", got, want)
	}
}

func TestSendMessageInThread(t *testing.T) {
	fake := sendChat{sent: &received[*chatv1.SendMessageRequest]{}}
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "send_message", map[string]any{"channel_id": "c1", "text": "Agreed.", "thread_id": "r1"}), `Message sent.
Id: m9
Channel: c1
Thread: r1
Sent at: 2026-12-12T09:30:00Z`)

	want := &chatv1.SendMessageRequest{ChannelId: "c1", Content: "Agreed.", ThreadRootId: "r1"}
	if got := fake.sent.only(t); !proto.Equal(got, want) {
		t.Errorf("sent %v, want %v", got, want)
	}
}

func TestSendMessageRefusesEmptyInput(t *testing.T) {
	fake := sendChat{sent: &received[*chatv1.SendMessageRequest]{}}
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
	cases := []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"channel_id": "c1", "text": " \n\t "}, "text is empty: write the message to send."},
		{map[string]any{"channel_id": "", "text": "Hi"}, "channel_id is required: take it from list_channels, list_direct_messages or open_direct_message."},
	}
	for _, tc := range cases {
		if got := tools.call(t, "send_message", tc.args); !got.IsError || got.Text != tc.want {
			t.Errorf("%v: got %+v, want error %q", tc.args, got, tc.want)
		}
	}
	if sent := fake.sent.all(); len(sent) != 0 {
		t.Errorf("sent %v, want nothing", sent)
	}
}

func TestSendMessagePermissionDenied(t *testing.T) {
	fake := sendChat{
		sent: &received[*chatv1.SendMessageRequest]{},
		err:  connect.NewError(connect.CodePermissionDenied, errors.New("only admins can post in this channel")),
	}
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
	got := tools.call(t, "send_message", map[string]any{"channel_id": "c2", "text": "Hi"})
	if want := "Permission denied: only admins can post in this channel."; !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}
