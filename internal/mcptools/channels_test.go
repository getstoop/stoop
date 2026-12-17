package mcptools

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

type channelsChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	spaceID  string
	channels []*chatv1.Channel
}

func (fake channelsChat) ListChannels(_ context.Context, req *connect.Request[chatv1.ListChannelsRequest]) (*connect.Response[chatv1.ListChannelsResponse], error) {
	if req.Msg.GetSpaceId() != fake.spaceID {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("space not found"))
	}
	return connect.NewResponse(&chatv1.ListChannelsResponse{Channels: fake.channels}), nil
}

func TestListChannels(t *testing.T) {
	tools := startHarness(t, fakes{Auth: personAuth, Chat: channelsChat{spaceID: "s1", channels: []*chatv1.Channel{
		{Id: "c1", Name: "general", Kind: chatv1.ChannelKind_CHANNEL_KIND_TEXT, UnreadCount: 3, AlertCount: 1, Topic: "Anything goes."},
		{Id: "c2", Name: "news", Kind: chatv1.ChannelKind_CHANNEL_KIND_TEXT, PostPolicy: chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_ADMINS},
		{Id: "c3", Name: "staff", Kind: chatv1.ChannelKind_CHANNEL_KIND_TEXT, Private: true, Muted: true},
		{Id: "c4", Name: "lounge", Kind: chatv1.ChannelKind_CHANNEL_KIND_VOICE},
	}}}, Options{})

	wantText(t, tools.call(t, "list_channels", map[string]any{"space_id": "s1"}), `4 channels.
- general · id: c1 · kind: text · unread: 3 · mentions and replies: 1
  Anything goes.
- news · id: c2 · kind: announcement
- staff · id: c3 · kind: text · private · muted
- lounge · id: c4 · kind: voice`)
}

func TestListChannelsUnknownSpace(t *testing.T) {
	tools := startHarness(t, fakes{Chat: channelsChat{spaceID: "s1"}}, Options{})
	got := tools.call(t, "list_channels", map[string]any{"space_id": "nope"})
	want := "Not found: space not found. Ids come from the list tools."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}

func TestListChannelsNeedsSpaceID(t *testing.T) {
	tools := startHarness(t, fakes{Chat: channelsChat{spaceID: "s1"}}, Options{})
	got := tools.call(t, "list_channels", map[string]any{"space_id": ""})
	if !got.IsError || got.Text != "space_id is required: take it from list_spaces." {
		t.Errorf("got %+v", got)
	}
}

// A bot's channels come without unread counts (TestListSpacesForABot).
func TestListChannelsForABot(t *testing.T) {
	tools := startHarness(t, fakes{Auth: botAuth, Chat: channelsChat{spaceID: "s1", channels: []*chatv1.Channel{
		{Id: "c1", Name: "general", Kind: chatv1.ChannelKind_CHANNEL_KIND_TEXT, UnreadCount: 3, AlertCount: 1},
	}}}, Options{})
	wantText(t, tools.call(t, "list_channels", map[string]any{"space_id": "s1"}), `1 channel.
- general · id: c1 · kind: text`)
}
