package mcptools

import (
	"context"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
)

type whoamiInput struct{}

func registerIdentity(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "whoami",
		Description: "Says which Stoop account the token acts as: its id, handle, display name, " +
			"whether it is a person or a bot, and what the token may do outside spaces.",
		Annotations: readOnly("Who am I"),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, _ whoamiInput) (*mcp.CallToolResult, any, error) {
		resp, err := clients.Auth.GetMe(ctx, connect.NewRequest(&authv1.GetMeRequest{}))
		if err != nil {
			return apiError(err), nil, nil
		}
		return textResult(formatMe(resp.Msg)), nil, nil
	})
}

func formatMe(me *authv1.GetMeResponse) string {
	user := me.GetUser()
	return lines(
		field("Name", displayName(user.GetDisplayName(), user.GetUsername())),
		field("Handle", "@"+user.GetUsername()),
		field("Id", user.GetId()),
		field("Kind", kindName(user.GetKind())),
		field("Server role", serverRoleName(user.GetRole())),
		field("Joined", formatTime(user.GetCreatedAt())),
		field("May do outside spaces", permissionList(me.GetPermissions())),
		flag(me.GetEmailRequired(), "Held: this server requires a confirmed email address and the account has none, "+
			"so other tools are refused until one is added and confirmed in the Stoop app."),
		"What it may do in each space is listed by list_spaces.",
	)
}

// displayName falls back to the handle for an account without a name.
func displayName(name, username string) string {
	if name == "" {
		return username
	}
	return name
}

func kindName(kind accessv1.IdentityKind) string {
	if kind == accessv1.IdentityKind_IDENTITY_KIND_BOT {
		return "bot"
	}
	return "person"
}

func serverRoleName(role authv1.InstanceRole) string {
	if role == authv1.InstanceRole_INSTANCE_ROLE_ADMIN {
		return "admin"
	}
	return "member"
}
