package mcptools

import "github.com/modelcontextprotocol/go-sdk/mcp"

// Options say which tools Register adds.
type Options struct {
	// Write adds the tools that change something on the server.
	Write bool
	// UploadDir, with Write, adds send_file, which posts files from this
	// folder and nowhere else. An absolute path to a directory.
	UploadDir string
}

// Register adds the tools to server. Each tool file has its own register
// function; a new file adds one line here.
func Register(server *mcp.Server, clients Clients, opts Options) {
	registerIdentity(server, clients)
	registerSpaces(server, clients)
	registerChannels(server, clients)
	registerMessages(server, clients)
	registerSearch(server, clients)
	registerDirectMessages(server, clients)
	registerMembers(server, clients)
	registerAttachments(server, clients)
	if opts.Write {
		registerWrite(server, clients, opts.UploadDir)
	}
}

// readOnly is the annotation every read tool carries.
func readOnly(title string) *mcp.ToolAnnotations {
	closedWorld := false
	return &mcp.ToolAnnotations{Title: title, ReadOnlyHint: true, OpenWorldHint: &closedWorld}
}
