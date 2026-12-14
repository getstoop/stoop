package mcptools

import "github.com/modelcontextprotocol/go-sdk/mcp"

// registerWrite adds the tools that change something on the server, which
// Register calls only with Options.Write. Each acts as the token's account
// and other people see what it does. send_file also needs an upload folder.
func registerWrite(server *mcp.Server, clients Clients, uploadDir string) {
	registerSendMessage(server, clients)
	registerAddReaction(server, clients)
	registerOpenDirectMessage(server, clients)
	registerEditMessage(server, clients)
	registerDeleteMessage(server, clients)
	registerCreatePoll(server, clients)
	registerCreateReminder(server, clients)
	registerCreateEvent(server, clients)
	if uploadDir != "" {
		registerSendFile(server, clients, uploadDir)
	}
}

// writes is the annotation of a write tool that only adds, never
// deletes or overwrites (those carry overwrites), and reaches only the
// Stoop server.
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
