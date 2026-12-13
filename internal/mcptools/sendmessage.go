package mcptools

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type sendMessageInput struct {
	ChannelID string `json:"channel_id" jsonschema:"Where to post: a channel's id from list_channels, or a conversation's id from list_direct_messages or open_direct_message."`
	Text      string `json:"text" jsonschema:"The message, in Markdown, at most 4000 characters (a mention token counts as its @handle)."`
	ThreadID  string `json:"thread_id,omitempty" jsonschema:"Optional: the id of a thread's first message, to reply in that thread instead of the channel."`
}

func registerSendMessage(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "send_message",
		Description: "Posts a message as the token's account in a channel or direct message, or as a reply " +
			"in a thread; the people there will see it and are notified as for any message. A mention token as " +
			"find_member gives it (<@u:ID:handle>) mentions a person; a plain @handle is just text. Where the account " +
			"may use them, @channel notifies everyone who can read the channel and @here those of them online now " +
			"(otherwise, and in a direct message, both are plain text), so do not write them unless asked to.",
		Annotations: writes("Send a message", false),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input sendMessageInput) (*mcp.CallToolResult, any, error) {
		if input.ChannelID == "" {
			return toolError("channel_id is required: take it from list_channels, list_direct_messages or open_direct_message."), nil, nil
		}
		if strings.TrimSpace(input.Text) == "" {
			return toolError("text is empty: write the message to send."), nil, nil
		}
		resp, err := clients.Chat.SendMessage(ctx, connect.NewRequest(&chatv1.SendMessageRequest{
			ChannelId:    input.ChannelID,
			Content:      input.Text,
			ThreadRootId: input.ThreadID,
		}))
		if err != nil {
			return apiError(err), nil, nil
		}
		return textResult(formatSent(resp.Msg.GetMessage())), nil, nil
	})
}

func formatSent(message *chatv1.Message) string {
	return lines(
		"Message sent.",
		field("Id", message.GetId()),
		field("Channel", message.GetChannelId()),
		field("Thread", message.GetThreadRootId()),
		field("Sent at", formatTime(message.GetCreatedAt())),
	)
}
