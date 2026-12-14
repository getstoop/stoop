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

// editChat saves an edit to m1, a reply in thread r1 of c1, unless err is
// set; noMessage answers without the message.
type editChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	edited    *received[*chatv1.EditMessageRequest]
	err       error
	noMessage bool
}

func (fake editChat) EditMessage(_ context.Context, req *connect.Request[chatv1.EditMessageRequest]) (*connect.Response[chatv1.EditMessageResponse], error) {
	fake.edited.add(req.Msg)
	if fake.err != nil {
		return nil, fake.err
	}
	if fake.noMessage {
		return connect.NewResponse(&chatv1.EditMessageResponse{}), nil
	}
	return connect.NewResponse(&chatv1.EditMessageResponse{Message: &chatv1.Message{
		Id:           req.Msg.GetMessageId(),
		ChannelId:    "c1",
		ThreadRootId: "r1",
		Content:      req.Msg.GetContent(),
		CreatedAt:    timestamppb.New(time.Date(2026, 12, 12, 9, 30, 0, 0, time.UTC)),
		EditedAt:     timestamppb.New(time.Date(2026, 12, 12, 9, 41, 0, 0, time.UTC)),
	}}), nil
}

func newEditChat() editChat {
	return editChat{edited: &received[*chatv1.EditMessageRequest]{}}
}

func TestEditMessage(t *testing.T) {
	fake := newEditChat()
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "edit_message", map[string]any{"message_id": "m1", "text": "Meet at **six**, not five."}), `Message edited.
Id: m1
Channel: c1
Thread: r1
Edited at: 2026-12-12T09:41:00Z`)

	want := &chatv1.EditMessageRequest{MessageId: "m1", Content: "Meet at **six**, not five."}
	if got := fake.edited.only(t); !proto.Equal(got, want) {
		t.Errorf("sent %v, want %v", got, want)
	}
}

func TestEditMessageNoMessageBack(t *testing.T) {
	fake := newEditChat()
	fake.noMessage = true
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "edit_message", map[string]any{"message_id": "m1", "text": "Fixed."}), `Message edited.
Id: m1
The server saved the edit but did not send the message back.`)
}

// The server refuses anyone but the author; the tool passes that on.
func TestEditMessageSomeoneElses(t *testing.T) {
	fake := newEditChat()
	fake.err = connect.NewError(connect.CodePermissionDenied, errors.New("you can only edit your own messages"))
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	got := tools.call(t, "edit_message", map[string]any{"message_id": "m2", "text": "Changed."})
	if want := "Permission denied: you can only edit your own messages."; !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}

func TestEditMessagePoll(t *testing.T) {
	fake := newEditChat()
	fake.err = connect.NewError(connect.CodeFailedPrecondition,
		errors.New("that message is a poll; it can be voted on, closed, pinned or deleted, and nothing else"))
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	got := tools.call(t, "edit_message", map[string]any{"message_id": "p1", "text": "Changed."})
	want := "The Stoop server refused the call: that message is a poll; it can be voted on, closed, pinned or deleted, and nothing else."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}

func TestEditMessageTimedOut(t *testing.T) {
	fake := newEditChat()
	fake.err = connect.NewError(connect.CodeDeadlineExceeded, errors.New("timed out"))
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	got := tools.call(t, "edit_message", map[string]any{"message_id": "m1", "text": "Fixed."})
	want := "The call to the Stoop server was cancelled or timed out. " +
		"The edit may or may not have been saved: read the message to check before trying again."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	fake.edited.only(t)
}

func TestEditMessageRefusesEmptyInput(t *testing.T) {
	fake := newEditChat()
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
	cases := []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"message_id": "m1", "text": " \n\t "}, "text is empty: write the whole new text of the message. To remove a message, use delete_message."},
		{map[string]any{"message_id": "", "text": "Hi"}, "message_id is required: take it from read_channel, read_thread or search_messages."},
	}
	for _, tc := range cases {
		if got := tools.call(t, "edit_message", tc.args); !got.IsError || got.Text != tc.want {
			t.Errorf("%v: got %+v, want error %q", tc.args, got, tc.want)
		}
	}
	if sent := fake.edited.all(); len(sent) != 0 {
		t.Errorf("sent %v, want nothing", sent)
	}
}
