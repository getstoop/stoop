package mcptools

import (
	"context"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type listChannelsInput struct {
	SpaceID string `json:"space_id" jsonschema:"The space's id, as list_spaces gives it."`
}

func registerChannels(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "list_channels",
		Description: "Lists the channels in one Stoop space that the account can see, with each " +
			"channel's id, kind (text, voice or announcement), whether it is private, topic, and for a person's account unread counts.",
		Annotations: readOnly("List channels"),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input listChannelsInput) (*mcp.CallToolResult, any, error) {
		if input.SpaceID == "" {
			return toolError("space_id is required: take it from list_spaces."), nil, nil
		}
		resp, err := clients.Chat.ListChannels(ctx, connect.NewRequest(&chatv1.ListChannelsRequest{SpaceId: input.SpaceID}))
		if err != nil {
			return apiError(err), nil, nil
		}
		reads, err := readsMessages(ctx, clients)
		if err != nil {
			return apiError(err), nil, nil
		}
		return textResult(formatChannels(resp.Msg.GetChannels(), reads)), nil, nil
	})
}

// formatChannels lists channels, with their unread counts when reads (see
// formatSpaces).
func formatChannels(channels []*chatv1.Channel, reads bool) string {
	out := []string{countLine(len(channels), "channel", "channels")}
	for _, channel := range channels {
		out = append(out,
			item(channel.GetName(), channel.GetId(),
				field("kind", channelKindName(channel)),
				flag(channel.GetPrivate(), "private"),
				countField("unread", unlessBot(reads, channel.GetUnreadCount())),
				countField("mentions and replies", unlessBot(reads, channel.GetAlertCount())),
				flag(channel.GetMuted(), "muted"),
			),
			detail(channel.GetTopic()),
		)
	}
	return lines(out...)
}

// channelKindName is the kind as the app shows it: an announcement
// channel is a text channel only admins post in.
func channelKindName(channel *chatv1.Channel) string {
	switch channel.GetKind() {
	case chatv1.ChannelKind_CHANNEL_KIND_VOICE:
		return "voice"
	case chatv1.ChannelKind_CHANNEL_KIND_DM:
		return "direct message"
	case chatv1.ChannelKind_CHANNEL_KIND_TEXT:
		if channel.GetPostPolicy() == chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_ADMINS {
			return "announcement"
		}
		return "text"
	}
	return ""
}
