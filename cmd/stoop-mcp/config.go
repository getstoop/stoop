package main

import (
	"errors"
	"net/url"
	"strconv"
	"strings"
)

// config is what the environment gives stoop-mcp.
type config struct {
	url   string
	token string
	write bool
}

// loadConfig reads STOOP_URL, STOOP_TOKEN and STOOP_MCP_WRITE through
// getenv. Its errors never contain the token.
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

	return config{url: strings.TrimRight(parsed.String(), "/"), token: token, write: write}, nil
}
