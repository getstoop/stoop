package mcptools

import (
	"context"
	"slices"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type openDirectMessageInput struct {
	UserIDs []string `json:"user_ids" jsonschema:"The other people's user ids, as find_member gives them: one for a conversation with one person, up to 9 for a group."`
}

func registerOpenDirectMessage(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "open_direct_message",
		Description: "Opens the token's account's direct message conversation with one or more people, " +
			"creating it if there is none (the people in it will see it in their list), and returns its id " +
			"to pass as channel_id to send_message or read_channel.",
		Annotations: writes("Open a direct message", true),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input openDirectMessageInput) (*mcp.CallToolResult, any, error) {
		if len(input.UserIDs) == 0 {
			return toolError("Give at least one user id in user_ids: take them from find_member."), nil, nil
		}
		if slices.Contains(input.UserIDs, "") {
			return toolError("user_ids holds an empty id: take the ids from find_member."), nil, nil
		}
		resp, err := clients.Chat.OpenDirectMessage(ctx, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: input.UserIDs}))
		if err != nil {
			return apiError(err), nil, nil
		}
		return textResult(formatOpenedDirectMessage(resp.Msg.GetDirectMessage())), nil, nil
	})
}

func formatOpenedDirectMessage(conversation *chatv1.DirectMessage) string {
	people := conversation.GetParticipants()
	out := []string{
		field("Conversation id", conversation.GetChannel().GetId()),
		countLine(len(people), "person in it, the account included", "people in it, the account included"),
	}
	for _, person := range people {
		out = append(out, item(displayName(person.GetDisplayName(), person.GetUsername()), person.GetId(),
			"@"+person.GetUsername(),
			flag(person.GetDeleted(), "deleted account"),
		))
	}
	return lines(out...)
}
