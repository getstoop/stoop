package webui

import (
	"io/fs"
	"strings"
)

// buildFile is the file the web build writes its id to (web/vite.config.ts),
// the same id it compiles into the page.
const buildFile = "build-id.txt"

// BuildID is the id of the embedded web build, or "" when the binary
// embeds none. The realtime gateway sends it in Ready, so a page loaded
// from an older server can tell it is out of date.
func BuildID() string {
	sub, err := fs.Sub(distFS, "dist")
	if err != nil {
		return ""
	}
	return buildID(sub)
}

func buildID(sub fs.FS) string {
	id, err := fs.ReadFile(sub, buildFile)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(id))
}
