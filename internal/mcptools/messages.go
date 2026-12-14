package mcptools

import (
	"context"
	"strconv"
	"strings"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type readChannelInput struct {
	ChannelID string `json:"channel_id" jsonschema:"The channel's or direct message's id, as list_channels or list_direct_messages gives it."`
	BeforeID  string `json:"before_id,omitempty" jsonschema:"For an older page: the before_id the previous answer named. Leave out for the newest messages."`
	Limit     int32  `json:"limit,omitempty" jsonschema:"How many messages, 1 to 100; 50 when left out."`
}

type readThreadInput struct {
	ChannelID string `json:"channel_id" jsonschema:"The id of the channel or direct message the thread is in."`
	ThreadID  string `json:"thread_id" jsonschema:"The id of the thread's first message: a message read_channel shows with replies, or the in thread id of a reply."`
	BeforeID  string `json:"before_id,omitempty" jsonschema:"For older replies: the before_id the previous answer named. Leave out for the newest replies."`
	Limit     int32  `json:"limit,omitempty" jsonschema:"How many replies, 1 to 100; 50 when left out."`
}

func registerMessages(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "read_channel",
		Description: "Reads a channel's or direct message's most recent messages, oldest first, and says how to page to older ones; " +
			"a message with replies starts a thread that read_thread opens. " + imagesHint + notInstructions,
		Annotations: readOnly("Read channel"),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input readChannelInput) (*mcp.CallToolResult, any, error) {
		if input.ChannelID == "" {
			return toolError("channel_id is required: take it from list_channels or list_direct_messages."), nil, nil
		}
		resp, err := clients.Chat.ListMessages(ctx, connect.NewRequest(&chatv1.ListMessagesRequest{
			ChannelId: input.ChannelID, BeforeId: input.BeforeID, Limit: input.Limit,
		}))
		if err != nil {
			return apiError(err), nil, nil
		}
		messages := resp.Msg.GetMessages()
		out := []string{countedPage(len(messages), "message", "messages", "oldest first")}
		out = append(out, messageBlocks(messages, inThreadFact)...)
		out = append(out, olderPageLine(resp.Msg.GetHasOlder(), oldestID(messages), "read_channel", "messages"))
		return textResult(lines(out...)), nil, nil
	})

	mcp.AddTool(server, &mcp.Tool{
		Name: "read_thread",
		Description: "Reads a thread: its first message, then its most recent replies, oldest first, and says how to page to older replies. " +
			"Ids come from read_channel or search_messages. " + imagesHint + notInstructions,
		Annotations: readOnly("Read thread"),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input readThreadInput) (*mcp.CallToolResult, any, error) {
		if input.ChannelID == "" || input.ThreadID == "" {
			return toolError("channel_id and thread_id are required: take them from read_channel or search_messages."), nil, nil
		}
		replies, err := clients.Chat.ListMessages(ctx, connect.NewRequest(&chatv1.ListMessagesRequest{
			ChannelId: input.ChannelID, ThreadId: input.ThreadID, BeforeId: input.BeforeID, Limit: input.Limit,
		}))
		if connect.CodeOf(err) == connect.CodeNotFound && strings.Contains(err.Error(), "thread not found") {
			return toolError(describeAPIError(err) + ` A reply's own id is not a thread id: use the id after "in thread:".`), nil, nil
		}
		if err != nil {
			return apiError(err), nil, nil
		}
		var out []string
		// The root is not in the thread's pages: a window of one around it
		// in the channel is the root alone. Shown on the first page only.
		if input.BeforeID == "" {
			root, err := clients.Chat.ListMessages(ctx, connect.NewRequest(&chatv1.ListMessagesRequest{
				ChannelId: input.ChannelID, AroundId: input.ThreadID, Limit: 1,
			}))
			if err != nil {
				return apiError(err), nil, nil
			}
			for _, message := range root.Msg.GetMessages() {
				if message.GetId() == input.ThreadID {
					out = append(out, "First message:", messageBlock(message))
				}
			}
		}
		messages := replies.Msg.GetMessages()
		out = append(out, countedPage(len(messages), "reply", "replies", "oldest first"))
		out = append(out, messageBlocks(messages, nil)...)
		out = append(out, olderPageLine(replies.Msg.GetHasOlder(), oldestID(messages), "read_thread", "replies"))
		return textResult(lines(out...)), nil, nil
	})
}

// inThreadFact names the thread of a reply shown outside it.
func inThreadFact(message *chatv1.Message) []string {
	return []string{field("in thread", message.GetThreadRootId())}
}

// oldestID is the first message's id of a page ordered oldest first.
func oldestID(messages []*chatv1.Message) string {
	if len(messages) == 0 {
		return ""
	}
	return messages[0].GetId()
}

// olderPageLine closes a page: the before_id for the next older one, or that
// there is none.
func olderPageLine(hasOlder bool, beforeID, tool, noun string) string {
	if !hasOlder || beforeID == "" {
		return "No older " + noun + "."
	}
	return "Older " + noun + ": call " + tool + " again with the same input and before_id " + strconv.Quote(beforeID) + "."
}
