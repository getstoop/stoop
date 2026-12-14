package main

import (
	"errors"
	"net/url"
	"os"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
)

// config is what the environment gives stoop-mcp.
type config struct {
	url       string
	token     string
	write     bool
	uploadDir string
}

// loadConfig reads STOOP_URL, STOOP_TOKEN, STOOP_MCP_WRITE and
// STOOP_MCP_UPLOAD_DIR through getenv. Its errors never contain the token.
func loadConfig(getenv func(string) string) (config, error) {
	rawURL := strings.TrimSpace(getenv("STOOP_URL"))
	if rawURL == "" {
		return config{}, errors.New("STOOP_URL is not set; set it to the Stoop server's address, e.g. https://chat.example.net")
	}
	parsed, err := url.Parse(rawURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" {
		return config{}, errors.New("STOOP_URL must be an http or https address, e.g. https://chat.example.net")
	}
	if parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" || parsed.User != nil {
		return config{}, errors.New("STOOP_URL must be the server's address alone, without a query, fragment or credentials")
	}

	token := strings.TrimSpace(getenv("STOOP_TOKEN"))
	if token == "" {
		return config{}, errors.New("STOOP_TOKEN is not set; make a personal token in Stoop under Profile → Security")
	}
	if !strings.HasPrefix(token, "stp_pat_") && !strings.HasPrefix(token, "stp_bot_") {
		return config{}, errors.New("STOOP_TOKEN must be a personal token (stp_pat_…) or a bot token (stp_bot_…)")
	}

	write := false
	if rawWrite := strings.TrimSpace(getenv("STOOP_MCP_WRITE")); rawWrite != "" {
		write, err = strconv.ParseBool(rawWrite)
		if err != nil {
			return config{}, errors.New("STOOP_MCP_WRITE must be true or false")
		}
	}

	uploadDir := getenv("STOOP_MCP_UPLOAD_DIR") // a path: used byte for byte
	if uploadDir != "" {
		if !filepath.IsAbs(uploadDir) {
			return config{}, errors.New("STOOP_MCP_UPLOAD_DIR must be an absolute path to a folder")
		}
		given, err := os.Stat(uploadDir)
		if err != nil || !given.IsDir() {
			return config{}, errors.New("STOOP_MCP_UPLOAD_DIR must be a folder that exists")
		}
		// Resolved as the file system reads it (a symlink before ".."),
		// never by tidying the text, which could name another folder.
		resolved, err := filepath.EvalSymlinks(uploadDir)
		if err != nil {
			return config{}, errors.New("STOOP_MCP_UPLOAD_DIR must be a folder that exists")
		}
		if info, err := os.Stat(resolved); err != nil || !os.SameFile(given, info) {
			return config{}, errors.New("STOOP_MCP_UPLOAD_DIR could not be resolved to the folder it names; give the folder's real path")
		}
		uploadDir = resolved
		if err := checkNotTooBroad(uploadDir, homeFolders(getenv)); err != nil {
			return config{}, err
		}
	}

	return config{url: strings.TrimRight(parsed.String(), "/"), token: token, write: write, uploadDir: uploadDir}, nil
}

// currentUser is the account's own record, a home folder when HOME is
// unset (an MCP client started from a desktop app can leave it out).
// Tests replace it.
var currentUser = user.Current

// homeFolders are the account's home folder as HOME and the account
// record give it; empty when neither does. Only an absolute path counts:
// a relative one (a literal ~) says nothing about where home is.
func homeFolders(getenv func(string) string) []string {
	var homes []string
	if home := getenv("HOME"); filepath.IsAbs(home) { // byte for byte
		homes = append(homes, home)
	}
	if account, err := currentUser(); err == nil && filepath.IsAbs(account.HomeDir) {
		homes = append(homes, account.HomeDir)
	}
	return homes
}

// checkNotTooBroad refuses dir when it is the file system root, a home
// folder or a folder above one: everything in it could be posted. It
// compares folders by identity (os.SameFile), so a symlink or another
// letter case on a case-insensitive disk is the same folder. The root is
// refused first, on its own; with no home folder known the rest refuses,
// since it can't tell.
func checkNotTooBroad(dir string, homes []string) error {
	tooBroad := errors.New("STOOP_MCP_UPLOAD_DIR must not be the file system root, your home folder or a folder above it; use a folder made for this")
	folder, err := os.Stat(dir)
	if err != nil {
		return tooBroad
	}
	if isRoot(dir, folder) {
		return tooBroad
	}
	if len(homes) == 0 {
		return errors.New("STOOP_MCP_UPLOAD_DIR can't be checked against your home folder because none is known; set HOME")
	}
	for _, home := range homes {
		starts := []string{home}
		if resolved, err := filepath.EvalSymlinks(home); err == nil {
			starts = append(starts, resolved)
		}
		for _, start := range starts {
			if aboveOrSame(folder, start) {
				return tooBroad
			}
		}
	}
	return nil
}

// isRoot is true when folder, at dir, is its own parent. The ".." is
// left for the file system to follow (Join would clean it away), so a
// symlink to the root is the root.
func isRoot(dir string, folder os.FileInfo) bool {
	parent, err := os.Stat(dir + string(filepath.Separator) + "..")
	return err == nil && os.SameFile(folder, parent)
}

// aboveOrSame is true when folder is start or a folder above it. The walk
// ends at the folder that is its own parent, the root.
func aboveOrSame(folder os.FileInfo, start string) bool {
	for above := filepath.Clean(start); ; above = filepath.Dir(above) {
		info, err := os.Stat(above)
		if err == nil {
			if os.SameFile(folder, info) {
				return true
			}
			if isRoot(above, info) {
				return false
			}
		}
		if filepath.Dir(above) == above {
			return false
		}
	}
}

// uploadDirNote is the line to print when an upload folder is set but
// the write switch is off, or "".
func uploadDirNote(cfg config) string {
	if cfg.uploadDir == "" || cfg.write {
		return ""
	}
	return "STOOP_MCP_UPLOAD_DIR is set, but send_file is off until STOOP_MCP_WRITE is on"
}
