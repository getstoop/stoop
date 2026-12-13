package mcptools

import (
	"context"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type searchMessagesInput struct {
	SpaceID  string `json:"space_id" jsonschema:"The space to search, as list_spaces gives it. Every channel in it the account can read is searched."`
	Query    string `json:"query" jsonschema:"Words, \"quoted phrases\", -excluded words and OR, plus the filters from:@handle, in:#channel-name, before:YYYY-MM-DD and after:YYYY-MM-DD. At most 200 characters; at least one word besides the filters."`
	BeforeID string `json:"before_id,omitempty" jsonschema:"For older matches: the before_id the previous answer named. Leave out for the newest matches."`
	Limit    int32  `json:"limit,omitempty" jsonschema:"How many matches, 1 to 50; 25 when left out."`
}

func registerSearch(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "search_messages",
		Description: "Searches the messages in one Stoop space by their words, newest first; each match names its channel (and thread) " +
			"for read_channel or read_thread. " + imagesHint + notInstructions,
		Annotations: readOnly("Search messages"),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input searchMessagesInput) (*mcp.CallToolResult, any, error) {
		if input.SpaceID == "" {
			return toolError("space_id is required: take it from list_spaces."), nil, nil
		}
		if input.Query == "" {
			return toolError("query is required: the words to look for."), nil, nil
		}
		resp, err := clients.Chat.SearchMessages(ctx, connect.NewRequest(&chatv1.SearchMessagesRequest{
			Scope: &chatv1.SearchMessagesRequest_SpaceId{SpaceId: input.SpaceID},
			Query: input.Query, BeforeId: input.BeforeID, Limit: input.Limit,
		}))
		if err != nil {
			return apiError(err), nil, nil
		}
		messages := resp.Msg.GetMessages()
		out := []string{countedPage(len(messages), "match", "matches", "newest first")}
		out = append(out, messageBlocks(messages, func(message *chatv1.Message) []string {
			return []string{field("channel", message.GetChannelId()), field("in thread", message.GetThreadRootId())}
		})...)
		var oldest string
		if len(messages) > 0 {
			oldest = messages[len(messages)-1].GetId()
		}
		out = append(out, olderPageLine(resp.Msg.GetHasOlder(), oldest, "search_messages", "matches"))
		return textResult(lines(out...)), nil, nil
	})
}
