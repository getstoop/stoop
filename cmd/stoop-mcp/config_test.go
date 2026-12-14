package main

import (
	"bytes"
	"errors"
	"os"
	"os/user"
	"path/filepath"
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

// withUser makes currentUser answer home, or fail when home is "".
func withUser(t *testing.T, home string) {
	t.Helper()
	saved := currentUser
	t.Cleanup(func() { currentUser = saved })
	currentUser = func() (*user.User, error) {
		if home == "" {
			return nil, errors.New("no account record")
		}
		return &user.User{HomeDir: home}, nil
	}
}

// uploadEnv is a valid environment with the upload folder and HOME set.
func uploadEnv(dir, home string) func(string) string {
	return envOf(map[string]string{
		"STOOP_URL": "https://chat.example.net", "STOOP_TOKEN": "stp_pat_secret",
		"STOOP_MCP_UPLOAD_DIR": dir, "HOME": home,
	})
}

// homeLayout makes <temp>/Users/casey with a folder for uploads in it.
func homeLayout(t *testing.T) (users, home, uploads string) {
	t.Helper()
	users = filepath.Join(t.TempDir(), "Users")
	home = filepath.Join(users, "casey")
	uploads = filepath.Join(home, "stoop-uploads")
	if err := os.MkdirAll(uploads, 0o700); err != nil {
		t.Fatal(err)
	}
	return users, home, uploads
}

func TestLoadConfigUploadDir(t *testing.T) {
	withUser(t, "")
	if cfg, err := loadConfig(envOf(map[string]string{"STOOP_URL": "https://chat.example.net", "STOOP_TOKEN": "stp_pat_secret"})); err != nil || cfg.uploadDir != "" {
		t.Errorf("unset: got %+v, %v", cfg, err)
	}

	users, home, uploads := homeLayout(t)
	realUploads, err := filepath.EvalSymlinks(uploads)
	if err != nil {
		t.Fatal(err)
	}
	if cfg, err := loadConfig(uploadEnv(uploads+"/", home)); err != nil || cfg.uploadDir != realUploads {
		t.Errorf("valid: got %+v, %v", cfg, err)
	}

	aFile := filepath.Join(uploads, "notes.txt")
	if err := os.WriteFile(aFile, []byte("hi"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(t.TempDir(), "home-link")
	if err := os.Symlink(home, link); err != nil {
		t.Fatal(err)
	}
	refusals := map[string]string{
		"relative":     "uploads",
		"missing":      filepath.Join(uploads, "missing"),
		"a file":       aFile,
		"root":         string(filepath.Separator),
		"home":         home,
		"home, dotted": filepath.Join(home, "stoop-uploads", ".."),
		"home by link": link,
		"above home":   users,
	}
	for name, dir := range refusals {
		_, err := loadConfig(uploadEnv(dir, home))
		if err == nil || !strings.HasPrefix(err.Error(), "STOOP_MCP_UPLOAD_DIR must ") {
			t.Errorf("%s: got %v", name, err)
		} else if strings.Contains(err.Error(), home) {
			t.Errorf("%s: the error repeats the path: %v", name, err)
		}
	}
}

func TestLoadConfigUploadDirHomeInOtherCase(t *testing.T) {
	withUser(t, "")
	_, home, _ := homeLayout(t)
	variant := filepath.Join(filepath.Dir(home), "CASEY")
	if _, err := os.Stat(variant); err != nil {
		t.Skip("the file system is case-sensitive")
	}
	if _, err := loadConfig(uploadEnv(variant, home)); err == nil || !strings.HasPrefix(err.Error(), "STOOP_MCP_UPLOAD_DIR must not be") {
		t.Errorf("got %v", err)
	}
}

func TestLoadConfigUploadDirWithoutHome(t *testing.T) {
	_, home, uploads := homeLayout(t)

	// HOME unset: the account record's home is checked instead.
	withUser(t, home)
	if _, err := loadConfig(uploadEnv(home, "")); err == nil || !strings.HasPrefix(err.Error(), "STOOP_MCP_UPLOAD_DIR must not be") {
		t.Errorf("home from the account record: got %v", err)
	}
	if _, err := loadConfig(uploadEnv(uploads, "")); err != nil {
		t.Errorf("a folder in it: got %v", err)
	}

	// No home folder at all: refused, since it can't be checked.
	withUser(t, "")
	_, err := loadConfig(uploadEnv(uploads, ""))
	if want := "STOOP_MCP_UPLOAD_DIR can't be checked against your home folder because none is known; set HOME"; err == nil || err.Error() != want {
		t.Errorf("no home: got %v, want %q", err, want)
	}
}

func TestUploadDirNote(t *testing.T) {
	if note := uploadDirNote(config{uploadDir: "/srv/uploads"}); note != "STOOP_MCP_UPLOAD_DIR is set, but send_file is off until STOOP_MCP_WRITE is on" {
		t.Errorf("folder without write: %q", note)
	}
	for _, cfg := range []config{{uploadDir: "/srv/uploads", write: true}, {write: true}, {}} {
		if note := uploadDirNote(cfg); note != "" {
			t.Errorf("%+v: %q", cfg, note)
		}
	}
}

func TestLoadConfigRefusals(t *testing.T) {
	cases := map[string]map[string]string{
		"no url":       {"STOOP_TOKEN": "stp_pat_secret"},
		"bad scheme":   {"STOOP_URL": "ftp://chat.example.net", "STOOP_TOKEN": "stp_pat_secret"},
		"no host":      {"STOOP_URL": "https://", "STOOP_TOKEN": "stp_pat_secret"},
		"port only":    {"STOOP_URL": "http://:8091", "STOOP_TOKEN": "stp_pat_secret"},
		"no token":     {"STOOP_URL": "https://chat.example.net"},
		"other token":  {"STOOP_URL": "https://chat.example.net", "STOOP_TOKEN": "stp_whsec_secret"},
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

func TestLoadConfigUploadDirRelativeHome(t *testing.T) {
	_, home, uploads := homeLayout(t)
	mustNot := "STOOP_MCP_UPLOAD_DIR must not be"
	setHome := "STOOP_MCP_UPLOAD_DIR can't be checked against your home folder because none is known; set HOME"

	// A literal ~ is no home folder; with no account record either, only
	// the root can be judged.
	withUser(t, "")
	if _, err := loadConfig(uploadEnv("/", "~")); err == nil || !strings.HasPrefix(err.Error(), mustNot) {
		t.Errorf("root: got %v", err)
	}
	if _, err := loadConfig(uploadEnv(uploads, "~")); err == nil || err.Error() != setHome {
		t.Errorf("other folder: got %v, want %q", err, setHome)
	}

	// With an account record, that home is used.
	withUser(t, home)
	if _, err := loadConfig(uploadEnv(home, "~")); err == nil || !strings.HasPrefix(err.Error(), mustNot) {
		t.Errorf("home by the record: got %v", err)
	}
	if _, err := loadConfig(uploadEnv(uploads, "~")); err != nil {
		t.Errorf("a folder in it: got %v", err)
	}
}

func TestLoadConfigUploadDirRootAlwaysRefused(t *testing.T) {
	_, home, _ := homeLayout(t)
	rootLink := filepath.Join(t.TempDir(), "root-link")
	if err := os.Symlink(string(filepath.Separator), rootLink); err != nil {
		t.Fatal(err)
	}
	for _, record := range []string{home, ""} {
		for _, envHome := range []string{home, "", "~", "relative/home"} {
			withUser(t, record)
			for _, dir := range []string{string(filepath.Separator), rootLink} {
				_, err := loadConfig(uploadEnv(dir, envHome))
				if err == nil || !strings.HasPrefix(err.Error(), "STOOP_MCP_UPLOAD_DIR must not be") {
					t.Errorf("record %q, HOME %q, %s: got %v", record, envHome, dir, err)
				}
			}
		}
	}
}

// TestLoadConfigUploadDirResolvedAsTheSystemReadsIt: with a/link pointing
// at b/child, a/link/../uploads is b/uploads, though its text tidies to
// a/uploads.
func TestLoadConfigUploadDirResolvedAsTheSystemReadsIt(t *testing.T) {
	_, home, _ := homeLayout(t)
	withUser(t, "")
	base := t.TempDir()
	for _, dir := range []string{"a/uploads", "b/child", "b/uploads"} {
		if err := os.MkdirAll(filepath.Join(base, dir), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(filepath.Join(base, "b", "child"), filepath.Join(base, "a", "link")); err != nil {
		t.Fatal(err)
	}
	cfg, err := loadConfig(uploadEnv(base+"/a/link/../uploads", home))
	if err != nil {
		t.Fatal(err)
	}
	want, err := filepath.EvalSymlinks(filepath.Join(base, "b", "uploads"))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.uploadDir != want {
		t.Errorf("uploadDir %q, want %q", cfg.uploadDir, want)
	}
}

// TestLoadConfigPathsUsedVerbatim: "share " and "share" are two folders,
// and so are "home " and "home"; neither value is trimmed.
func TestLoadConfigPathsUsedVerbatim(t *testing.T) {
	withUser(t, "")
	base := t.TempDir()
	for _, dir := range []string{"share ", "share", "home ", "home"} {
		if err := os.Mkdir(filepath.Join(base, dir), 0o700); err != nil {
			t.Fatal(err)
		}
	}

	spaced := filepath.Join(base, "share ")
	cfg, err := loadConfig(uploadEnv(spaced, filepath.Join(base, "home ")))
	if err != nil {
		t.Fatal(err)
	}
	want, err := filepath.EvalSymlinks(spaced)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.uploadDir != want {
		t.Errorf("uploadDir %q, want %q", cfg.uploadDir, want)
	}

	// The real home is "home "; a symlink to it is refused.
	link := filepath.Join(t.TempDir(), "home-link")
	if err := os.Symlink(filepath.Join(base, "home "), link); err != nil {
		t.Fatal(err)
	}
	if _, err := loadConfig(uploadEnv(link, filepath.Join(base, "home "))); err == nil || !strings.HasPrefix(err.Error(), "STOOP_MCP_UPLOAD_DIR must not be") {
		t.Errorf("home ending in a space: got %v", err)
	}

	// Only whitespace is a path like any other, and not an absolute one.
	if _, err := loadConfig(uploadEnv("  ", filepath.Join(base, "home "))); err == nil || err.Error() != "STOOP_MCP_UPLOAD_DIR must be an absolute path to a folder" {
		t.Errorf("whitespace: got %v", err)
	}
}
