package mcptools

import "github.com/modelcontextprotocol/go-sdk/mcp"

// registerWrite adds the tools that change something on the server, which
// Register calls only with Options.Write. Each acts as the token's account
// and other people see what it does.
func registerWrite(server *mcp.Server, clients Clients) {
	registerSendMessage(server, clients)
	registerAddReaction(server, clients)
	registerOpenDirectMessage(server, clients)
}

// writes is the annotation every write tool carries: it adds, never
// deletes or overwrites, and reaches only the Stoop server.
func writes(title string, idempotent bool) *mcp.ToolAnnotations {
	additive := false
	closedWorld := false
	return &mcp.ToolAnnotations{
		Title:           title,
		DestructiveHint: &additive,
		IdempotentHint:  idempotent,
		OpenWorldHint:   &closedWorld,
	}
}
