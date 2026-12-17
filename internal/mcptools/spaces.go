package mcptools

import (
	"context"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type listSpacesInput struct{}

func registerSpaces(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "list_spaces",
		Description: "Lists the Stoop spaces (communities) the account is in, with each space's id, " +
			"role, description and what the token may do there, and for a person's account its unread state. " +
			"Use a space id with list_channels.",
		Annotations: readOnly("List spaces"),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, _ listSpacesInput) (*mcp.CallToolResult, any, error) {
		resp, err := clients.Chat.ListSpaces(ctx, connect.NewRequest(&chatv1.ListSpacesRequest{}))
		if err != nil {
			return apiError(err), nil, nil
		}
		reads, err := readsMessages(ctx, clients)
		if err != nil {
			return apiError(err), nil, nil
		}
		return textResult(formatSpaces(resp.Msg.GetSpaces(), reads)), nil, nil
	})
}

// formatSpaces lists spaces, with what is unread in each when reads: a
// bot reads nothing, so for one it would only ever say everything.
func formatSpaces(spaces []*chatv1.Space, reads bool) string {
	out := []string{countLine(len(spaces), "space", "spaces")}
	for _, space := range spaces {
		out = append(out,
			item(space.GetName(), space.GetId(),
				field("role", spaceRoleName(space.GetMyRole())),
				flag(reads && space.GetHasUnread(), "unread"),
				countField("mentions and replies", unlessBot(reads, space.GetAlertCount())),
				flag(space.GetMuted(), "muted"),
			),
			detail(space.GetDescription()),
			detail(field("may", permissionList(space.GetMyPermissions()))),
		)
	}
	return lines(out...)
}

func spaceRoleName(role chatv1.SpaceRole) string {
	switch role {
	case chatv1.SpaceRole_SPACE_ROLE_OWNER:
		return "owner"
	case chatv1.SpaceRole_SPACE_ROLE_ADMIN:
		return "admin"
	case chatv1.SpaceRole_SPACE_ROLE_MEMBER:
		return "member"
	case chatv1.SpaceRole_SPACE_ROLE_BOT:
		return "bot"
	}
	return ""
}
