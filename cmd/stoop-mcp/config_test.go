package main

import (
	"bytes"
	"strings"
	"testing"
)

func envOf(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestLoadConfig(t *testing.T) {
	cfg, err := loadConfig(envOf(map[string]string{
		"STOOP_URL":       "https://chat.example.net/",
		"STOOP_TOKEN":     "stp_pat_secret",
		"STOOP_MCP_WRITE": "1",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.url != "https://chat.example.net" || cfg.token != "stp_pat_secret" || !cfg.write {
		t.Errorf("got %+v", cfg)
	}
}

func TestLoadConfigWriteOffByDefault(t *testing.T) {
	cfg, err := loadConfig(envOf(map[string]string{"STOOP_URL": "http://localhost:8091", "STOOP_TOKEN": "stp_bot_secret"}))
	if err != nil || cfg.write {
		t.Errorf("got %+v, %v", cfg, err)
	}
}

func TestLoadConfigRefusals(t *testing.T) {
	cases := map[string]map[string]string{
		"no url":       {"STOOP_TOKEN": "stp_pat_secret"},
		"bad scheme":   {"STOOP_URL": "ftp://chat.example.net", "STOOP_TOKEN": "stp_pat_secret"},
		"no host":      {"STOOP_URL": "https://", "STOOP_TOKEN": "stp_pat_secret"},
		"port only":    {"STOOP_URL": "http://:8091", "STOOP_TOKEN": "stp_pat_secret"},
		"no token":     {"STOOP_URL": "https://chat.example.net"},
		"hook token":   {"STOOP_URL": "https://chat.example.net", "STOOP_TOKEN": "stp_hook_secret"},
		"bad write":    {"STOOP_URL": "https://chat.example.net", "STOOP_TOKEN": "stp_pat_secret", "STOOP_MCP_WRITE": "yes please"},
		"url with key": {"STOOP_URL": "https://chat.example.net/?key=1", "STOOP_TOKEN": "stp_pat_secret"},
		"bare ?":       {"STOOP_URL": "https://chat.example.net/?", "STOOP_TOKEN": "stp_pat_secret"},
	}
	for name, env := range cases {
		_, err := loadConfig(envOf(env))
		if err == nil {
			t.Errorf("%s: no error", name)
		} else if strings.Contains(err.Error(), "secret") {
			t.Errorf("%s: the error repeats the token: %v", name, err)
		}
	}
}

func TestRunRefusesBadConfigOnStderr(t *testing.T) {
	var out, errOut bytes.Buffer
	code := run(nil, envOf(map[string]string{"STOOP_TOKEN": "stp_pat_secret"}), &out, &errOut)
	if code == 0 || out.Len() != 0 {
		t.Errorf("code %d, stdout %q", code, out.String())
	}
	if got := errOut.String(); !strings.HasPrefix(got, "stoop-mcp: STOOP_URL is not set") || strings.Count(got, "\n") != 1 {
		t.Errorf("stderr %q", got)
	}
}

func TestRunVersion(t *testing.T) {
	var out, errOut bytes.Buffer
	if code := run([]string{"--version"}, envOf(nil), &out, &errOut); code != 0 {
		t.Fatalf("code %d, stderr %q", code, errOut.String())
	}
	if !strings.HasPrefix(out.String(), "stoop-mcp ") {
		t.Errorf("stdout %q", out.String())
	}
}
