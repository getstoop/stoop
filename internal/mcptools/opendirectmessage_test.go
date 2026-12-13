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

type openDMChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	opened *received[*chatv1.OpenDirectMessageRequest]
	err    error
}

func (fake openDMChat) OpenDirectMessage(_ context.Context, req *connect.Request[chatv1.OpenDirectMessageRequest]) (*connect.Response[chatv1.OpenDirectMessageResponse], error) {
	fake.opened.add(req.Msg)
	if fake.err != nil {
		return nil, fake.err
	}
	return connect.NewResponse(&chatv1.OpenDirectMessageResponse{DirectMessage: &chatv1.DirectMessage{
		Channel: &chatv1.Channel{Id: "dm1", Kind: chatv1.ChannelKind_CHANNEL_KIND_DM},
		Participants: []*chatv1.MessageAuthor{
			{Id: "u1", Username: "casey", DisplayName: "Casey"},
			{Id: "u2", Username: "ali"},
			{Id: "u3", Username: "robin", DisplayName: "Robin", Deleted: true},
		},
	}}), nil
}

func TestOpenDirectMessage(t *testing.T) {
	fake := openDMChat{opened: &received[*chatv1.OpenDirectMessageRequest]{}}
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "open_direct_message", map[string]any{"user_ids": []string{"u2", "u3"}}), `Conversation id: dm1
3 people in it, the account included.
- Casey · id: u1 · @casey
- ali · id: u2 · @ali
- Robin · id: u3 · @robin · deleted account`)

	want := &chatv1.OpenDirectMessageRequest{UserIds: []string{"u2", "u3"}}
	if got := fake.opened.only(t); !proto.Equal(got, want) {
		t.Errorf("opened %v, want %v", got, want)
	}
}

func TestOpenDirectMessageRefusesEmptyInput(t *testing.T) {
	fake := openDMChat{opened: &received[*chatv1.OpenDirectMessageRequest]{}}
	tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
	cases := []struct {
		ids  []string
		want string
	}{
		{[]string{}, "Give at least one user id in user_ids: take them from find_member."},
		{[]string{"u2", ""}, "user_ids holds an empty id: take the ids from find_member."},
	}
	for _, tc := range cases {
		if got := tools.call(t, "open_direct_message", map[string]any{"user_ids": tc.ids}); !got.IsError || got.Text != tc.want {
			t.Errorf("%v: got %+v, want error %q", tc.ids, got, tc.want)
		}
	}
	if opened := fake.opened.all(); len(opened) != 0 {
		t.Errorf("opened %v, want nothing", opened)
	}
}

// The server's refusals for bots read as one sentence each.
func TestOpenDirectMessageBotRefusals(t *testing.T) {
	cases := map[string]string{
		"bots can't open direct messages":                    "Permission denied: bots can't open direct messages.",
		"bots can't be messaged directly":                    "Permission denied: bots can't be messaged directly.",
		"you can only message people you share a space with": "Permission denied: you can only message people you share a space with.",
	}
	for reason, want := range cases {
		fake := openDMChat{
			opened: &received[*chatv1.OpenDirectMessageRequest]{},
			err:    connect.NewError(connect.CodePermissionDenied, errors.New(reason)),
		}
		tools := startHarness(t, fakes{Chat: fake}, Options{Write: true})
		if got := tools.call(t, "open_direct_message", map[string]any{"user_ids": []string{"u2"}}); !got.IsError || got.Text != want {
			t.Errorf("got %+v, want error %q", got, want)
		}
	}
}
