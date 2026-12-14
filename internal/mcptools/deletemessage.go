package mcptools

import (
	"context"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type deleteMessageInput struct {
	ChannelID string `json:"channel_id" jsonschema:"The id of the channel or direct message the message is in, as read_channel, read_thread or search_messages give it."`
	MessageID string `json:"message_id" jsonschema:"The id of one of the account's own messages; a thread reply's own id works too, with no thread id needed."`
}

func registerDeleteMessage(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "delete_message",
		Description: "Deletes one of the token's account's own messages, a thread reply included; everyone who could read " +
			"it sees it go, with its attachments, reactions and pin. It cannot be undone: delete only when asked to, or to " +
			"take back the account's own mistake. A message with replies stays in the channel as a deleted placeholder and " +
			"its replies remain. The tool reads the message first and deletes nothing written by anyone else, even where " +
			"the account could remove other people's messages. Take the ids from read_channel, read_thread or search_messages.",
		Annotations: overwrites("Delete a message", true),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input deleteMessageInput) (*mcp.CallToolResult, any, error) {
		if input.ChannelID == "" || input.MessageID == "" {
			return toolError("channel_id and message_id are required: take them from read_channel, read_thread or search_messages."), nil, nil
		}
		me, err := clients.Auth.GetMe(ctx, connect.NewRequest(&authv1.GetMeRequest{}))
		if err != nil {
			return toolError(describeAPIError(err) + " Nothing was deleted."), nil, nil
		}
		myID := me.Msg.GetUser().GetId()
		if myID == "" {
			return toolError("The account could not be identified, so nothing was deleted."), nil, nil
		}
		message, err := findMessage(ctx, clients, input.ChannelID, input.MessageID)
		if connect.CodeOf(err) == connect.CodeNotFound {
			return toolError(describeAPIError(err) + " It may have been deleted already; nothing was deleted."), nil, nil
		}
		if err != nil {
			return toolError(describeAPIError(err) + " Nothing was deleted."), nil, nil
		}
		switch {
		case message == nil:
			return toolError("No message with that id was found in that channel, so nothing was deleted: it may have " +
				"been deleted already, or channel_id is not the channel it is in."), nil, nil
		case message.GetDeleted():
			return textResult(lines(
				"The message was already deleted; nothing was sent.",
				field("Id", message.GetId()),
				field("Channel", message.GetChannelId()),
			)), nil, nil
		case message.GetAuthor().GetId() != myID:
			return toolError("That message was written by someone else, so it was not deleted: this tool deletes only " +
				"the account's own messages."), nil, nil
		case !authorDeletable(message):
			return toolError("That message is a system message, a record of something done in the channel, so it was " +
				"not deleted: this tool deletes only messages, polls, reminders and events the account wrote."), nil, nil
		}
		_, err = clients.Chat.DeleteMessage(ctx, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: message.GetId()}))
		if err != nil && refused(err) {
			return apiError(err), nil, nil
		}
		if err != nil {
			return toolError(describeAPIError(err) + " The message may or may not have been deleted: read the channel " +
				"to check before trying again."), nil, nil
		}
		placeholder := ""
		if message.GetThreadRootId() == "" && message.GetThread().GetReplyCount() > 0 {
			placeholder = "It had replies, so it stays in the channel as a deleted placeholder and the replies remain."
		}
		return textResult(lines(
			"Message deleted.",
			field("Id", message.GetId()),
			field("Channel", message.GetChannelId()),
			field("Thread", message.GetThreadRootId()),
			placeholder,
		)), nil, nil
	})
}

// findMessage reads one message by id. A window of one around it is the
// message itself, or for a reply shown only in its thread, the root and
// the thread's id, so the reply is read from that thread. nil when the
// answer holds no message with that id.
func findMessage(ctx context.Context, clients Clients, channelID, messageID string) (*chatv1.Message, error) {
	resp, err := clients.Chat.ListMessages(ctx, connect.NewRequest(&chatv1.ListMessagesRequest{
		ChannelId: channelID, AroundId: messageID, Limit: 1,
	}))
	if err != nil {
		return nil, err
	}
	found := withID(resp.Msg.GetMessages(), messageID)
	thread := resp.Msg.GetThreadRootId()
	if found != nil || thread == "" {
		return found, nil
	}
	resp, err = clients.Chat.ListMessages(ctx, connect.NewRequest(&chatv1.ListMessagesRequest{
		ChannelId: channelID, ThreadId: thread, AroundId: messageID, Limit: 1,
	}))
	if err != nil {
		return nil, err
	}
	return withID(resp.Msg.GetMessages(), messageID), nil
}

func withID(messages []*chatv1.Message, id string) *chatv1.Message {
	for _, message := range messages {
		if message.GetId() == id {
			return message
		}
	}
	return nil
}

// authorDeletable is a message its author deletes as their own: one
// someone wrote, a poll, a reminder or an event. Any other system row is
// for moderators, which this tool never acts as.
func authorDeletable(message *chatv1.Message) bool {
	event := message.GetEvent()
	if event == nil {
		return true
	}
	switch event.GetKind().(type) {
	case *chatv1.SystemEvent_Poll, *chatv1.SystemEvent_Reminder, *chatv1.SystemEvent_ScheduledEvent:
		return true
	}
	return false
}

// overwrites is the annotation of a write tool that changes or removes
// what is there; writes is for the ones that only add.
func overwrites(title string, idempotent bool) *mcp.ToolAnnotations {
	destructive := true
	closedWorld := false
	return &mcp.ToolAnnotations{
		Title:           title,
		DestructiveHint: &destructive,
		IdempotentHint:  idempotent,
		OpenWorldHint:   &closedWorld,
	}
}
