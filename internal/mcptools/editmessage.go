package mcptools

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type editMessageInput struct {
	MessageID string `json:"message_id" jsonschema:"The id of one of the account's own messages, as read_channel, read_thread or search_messages give it; a thread reply's own id works too."`
	Text      string `json:"text" jsonschema:"The new text, in Markdown, replacing the whole message, at most 4000 characters (a mention token counts as its @handle)."`
}

func registerEditMessage(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "edit_message",
		Description: "Replaces the entire text of one of the token's account's own messages with new text; everyone who " +
			"can read the message sees the new text, marked as edited. Its attachments stay. An edit notifies nobody: a " +
			"mention token it adds (<@u:ID:handle>) shows as a mention but tells no one, and @channel and @here tell no one. " +
			"Only the account's own messages can be edited, and not a deleted message, a poll, an event or another " +
			"system message; the server refuses the rest. Take the message's id from read_channel, read_thread or search_messages.",
		Annotations: overwrites("Edit a message", true),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input editMessageInput) (*mcp.CallToolResult, any, error) {
		if input.MessageID == "" {
			return toolError("message_id is required: take it from read_channel, read_thread or search_messages."), nil, nil
		}
		if strings.TrimSpace(input.Text) == "" {
			return toolError("text is empty: write the whole new text of the message. To remove a message, use delete_message."), nil, nil
		}
		resp, err := clients.Chat.EditMessage(ctx, connect.NewRequest(&chatv1.EditMessageRequest{
			MessageId: input.MessageID,
			Content:   input.Text,
		}))
		if err != nil && refused(err) {
			return apiError(err), nil, nil
		}
		if err != nil {
			return toolError(describeAPIError(err) + " The edit may or may not have been saved: read the message " +
				"to check before trying again."), nil, nil
		}
		message := resp.Msg.GetMessage()
		if message == nil {
			return textResult(lines(
				"Message edited.",
				field("Id", input.MessageID),
				"The server saved the edit but did not send the message back.",
			)), nil, nil
		}
		return textResult(lines(
			"Message edited.",
			field("Id", message.GetId()),
			field("Channel", message.GetChannelId()),
			field("Thread", message.GetThreadRootId()),
			field("Edited at", formatTime(message.GetEditedAt())),
		)), nil, nil
	})
}
