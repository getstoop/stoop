package mcptools

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

// pngBytes start like a PNG, which is all the fake's sniffing needs.
var pngBytes = append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 40)...)

// upload is one POST /files/upload the fake received.
type upload struct {
	authorization string
	fields        map[string][]string
	filename      string
	data          []byte
}

// fakeUploads serves POST /files/upload, answering 201 with ids f1, f2…
// unless upload number failAt (from 1) is refused with failStatus and
// failBody.
type fakeUploads struct {
	mu         sync.Mutex
	got        []upload
	failAt     int
	failStatus int
	failBody   string
	failHeader http.Header
}

func (fake *fakeUploads) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.NotFound(w, r)
		return
	}
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	part, header, err := r.FormFile("file")
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	data, _ := io.ReadAll(part)
	fake.mu.Lock()
	fake.got = append(fake.got, upload{
		authorization: r.Header.Get("Authorization"),
		fields:        r.MultipartForm.Value,
		filename:      header.Filename,
		data:          data,
	})
	number := len(fake.got)
	fake.mu.Unlock()
	if number == fake.failAt {
		for key, values := range fake.failHeader {
			w.Header()[key] = values
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(fake.failStatus)
		_, _ = io.WriteString(w, fake.failBody)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id": "f" + strconv.Itoa(number), "name": header.Filename,
		"contentType": http.DetectContentType(data), "size": len(data),
	})
}

func (fake *fakeUploads) all() []upload {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	return slices.Clone(fake.got)
}

// sendFileRig is a harness with an upload folder, an upload fake and a
// SendMessage fake.
type sendFileRig struct {
	tools   *harness
	folder  string
	uploads *fakeUploads
	chat    sendChat
}

func startSendFile(t *testing.T, uploads *fakeUploads, sendErr error) *sendFileRig {
	t.Helper()
	folder := filepath.Join(t.TempDir(), "uploads")
	if err := os.Mkdir(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	chat := sendChat{sent: &received[*chatv1.SendMessageRequest]{}, err: sendErr}
	tools := startHarness(t, fakes{Chat: chat, Files: uploads}, Options{Write: true, UploadDir: folder})
	return &sendFileRig{tools: tools, folder: folder, uploads: uploads, chat: chat}
}

// write puts a file in the upload folder, making its folders.
func (rig *sendFileRig) write(t *testing.T, rel string, data []byte) string {
	t.Helper()
	full := filepath.Join(rig.folder, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return full
}

// wantNothingSent fails unless no upload and no message went out.
func (rig *sendFileRig) wantNothingSent(t *testing.T) {
	t.Helper()
	if got := rig.uploads.all(); len(got) != 0 {
		t.Errorf("uploaded %d files, want none", len(got))
	}
	if sent := rig.chat.sent.all(); len(sent) != 0 {
		t.Errorf("sent %v, want nothing", sent)
	}
}

func TestSendFile(t *testing.T) {
	rig := startSendFile(t, &fakeUploads{}, nil)
	rig.write(t, "notes.txt", []byte("hello\n"))

	wantText(t, rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"notes.txt"}}), `Message sent with 1 file.
Id: m9
Channel: c1
Sent at: 2026-12-12T09:30:00Z
Files:
- notes.txt · 6 bytes · text/plain`)

	got := rig.uploads.all()
	if len(got) != 1 {
		t.Fatalf("got %d uploads, want 1", len(got))
	}
	if got[0].authorization != "Bearer "+testToken {
		t.Errorf("authorization %q", got[0].authorization)
	}
	if want := map[string][]string{"channel_id": {"c1"}}; !mapsEqual(got[0].fields, want) {
		t.Errorf("fields %v, want %v", got[0].fields, want)
	}
	if got[0].filename != "notes.txt" || string(got[0].data) != "hello\n" {
		t.Errorf("file %q %q", got[0].filename, got[0].data)
	}
	want := &chatv1.SendMessageRequest{ChannelId: "c1", AttachmentIds: []string{"f1"}}
	if sent := rig.chat.sent.only(t); !proto.Equal(sent, want) {
		t.Errorf("sent %v, want %v", sent, want)
	}
}

func TestSendFileSeveralInThread(t *testing.T) {
	rig := startSendFile(t, &fakeUploads{}, nil)
	rig.write(t, "photos/cat.png", pngBytes)
	rig.write(t, "notes.txt", []byte("hello\n"))
	realFolder, err := filepath.EvalSymlinks(rig.folder)
	if err != nil {
		t.Fatal(err)
	}
	notes := filepath.Join(realFolder, "notes.txt")

	// The second path is absolute, inside the folder.
	wantText(t, rig.tools.call(t, "send_file", map[string]any{
		"channel_id": "c1", "paths": []string{"photos/cat.png", notes}, "text": "Here they are.", "thread_id": "r1",
	}), `Message sent with 2 files.
Id: m9
Channel: c1
Thread: r1
Sent at: 2026-12-12T09:30:00Z
Files:
- photos/cat.png · 48 bytes · image/png
- notes.txt · 6 bytes · text/plain`)

	got := rig.uploads.all()
	if len(got) != 2 {
		t.Fatalf("got %d uploads, want 2", len(got))
	}
	if got[0].filename != "cat.png" || string(got[0].data) != string(pngBytes) || got[1].filename != "notes.txt" {
		t.Errorf("uploads %q, %q", got[0].filename, got[1].filename)
	}
	for _, each := range got {
		if each.authorization != "Bearer "+testToken || !mapsEqual(each.fields, map[string][]string{"channel_id": {"c1"}}) {
			t.Errorf("upload %q: authorization %q, fields %v", each.filename, each.authorization, each.fields)
		}
	}
	want := &chatv1.SendMessageRequest{ChannelId: "c1", Content: "Here they are.", AttachmentIds: []string{"f1", "f2"}, ThreadRootId: "r1"}
	if sent := rig.chat.sent.only(t); !proto.Equal(sent, want) {
		t.Errorf("sent %v, want %v", sent, want)
	}
}

func TestSendFileRefusesPathsOutsideTheFolder(t *testing.T) {
	rig := startSendFile(t, &fakeUploads{}, nil)
	rig.write(t, "photos/cat.png", pngBytes)
	parent := filepath.Dir(rig.folder)
	outside := filepath.Join(parent, "outside")
	if err := os.Mkdir(outside, 0o700); err != nil {
		t.Fatal(err)
	}
	secret := filepath.Join(outside, "secret.txt")
	if err := os.WriteFile(secret, []byte("key"), 0o600); err != nil {
		t.Fatal(err)
	}
	// A sibling whose name starts with the folder's: /a/bc beside /a/b.
	sibling := filepath.Join(parent, "uploads-more")
	if err := os.Mkdir(sibling, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sibling, "x.txt"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, filepath.Join(rig.folder, "link.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(rig.folder, "linked")); err != nil {
		t.Fatal(err)
	}

	paths := map[string]string{
		"parent":            "../outside/secret.txt",
		"parent, missing":   "../outside/missing.txt",
		"absolute outside":  secret,
		"prefix sibling":    filepath.Join(sibling, "x.txt"),
		"symlink outside":   "link.txt",
		"symlinked folder":  "linked/secret.txt",
		"directory":         "photos",
		"the folder":        ".",
		"missing":           "nothing.txt",
		"nul":               "photos/cat.png\x00",
		"newline":           "photos/cat.png\nnotes.txt",
		"empty":             "",
		"slash":             "/",
		"escape and return": "../uploads-more/../outside/secret.txt",
	}
	want := "Path 1 is not a file in the upload folder: paths are relative to it, e.g. report.pdf or photos/cat.png. Nothing was sent."
	for name, given := range paths {
		got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{given}})
		if !got.IsError || got.Text != want {
			t.Errorf("%s: got %+v, want error %q", name, got, want)
		}
		if strings.Contains(got.Text, parent) {
			t.Errorf("%s: the answer shows the folder's path", name)
		}
	}
	// A good path before a bad one still sends nothing.
	got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"photos/cat.png", "link.txt"}})
	if want := strings.Replace(want, "Path 1", "Path 2", 1); !got.IsError || got.Text != want {
		t.Errorf("second path: got %+v, want error %q", got, want)
	}
	rig.wantNothingSent(t)
}

func TestSendFileRefusesHiddenFiles(t *testing.T) {
	rig := startSendFile(t, &fakeUploads{}, nil)
	rig.write(t, ".env", []byte("TOKEN=x"))
	rig.write(t, "repo/.git/config", []byte("[core]"))
	if err := os.Symlink(".env", filepath.Join(rig.folder, "visible.txt")); err != nil {
		t.Fatal(err)
	}
	want := "Path 1 is a hidden file or inside a hidden folder (a name starting with a dot), and those can't be sent. Nothing was sent."
	for _, given := range []string{".env", "repo/.git/config", "visible.txt", ".ssh/id_ed25519"} {
		got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{given}})
		if !got.IsError || got.Text != want {
			t.Errorf("%q: got %+v, want error %q", given, got, want)
		}
	}
	rig.wantNothingSent(t)
}

func TestSendFileRefusesSizeCountAndRepeats(t *testing.T) {
	rig := startSendFile(t, &fakeUploads{}, nil)
	rig.write(t, "notes.txt", []byte("hello\n"))
	rig.write(t, "empty.txt", nil)
	if err := os.Link(filepath.Join(rig.folder, "notes.txt"), filepath.Join(rig.folder, "hardlink.txt")); err != nil {
		t.Fatal(err)
	}
	big := rig.write(t, "big.bin", nil)
	if err := os.Truncate(big, maxSendFileBytes+1); err != nil {
		t.Fatal(err)
	}
	eleven := make([]string, 11)
	for index := range eleven {
		eleven[index] = "notes.txt"
	}
	cases := []struct {
		paths []string
		want  string
	}{
		{[]string{"big.bin"}, "big.bin is 25.0 MB, over the 25 MB limit for a file. Nothing was sent."},
		{[]string{"empty.txt"}, "empty.txt is empty: there is nothing to send. Nothing was sent."},
		{[]string{}, "paths must list 1 to 10 files: one message carries at most 10."},
		{eleven, "paths must list 1 to 10 files: one message carries at most 10."},
		{[]string{"notes.txt", "./notes.txt"}, "Path 2 names the same file as an earlier one: list each file once. Nothing was sent."},
		{[]string{"notes.txt", "hardlink.txt"}, "Path 2 names the same file as an earlier one: list each file once. Nothing was sent."},
	}
	for _, tc := range cases {
		got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": tc.paths})
		if !got.IsError || got.Text != tc.want {
			t.Errorf("%v: got %+v, want error %q", tc.paths, got, tc.want)
		}
	}
	rig.wantNothingSent(t)
}

func TestSendFileUploadFailsMidway(t *testing.T) {
	uploads := &fakeUploads{failAt: 2, failStatus: http.StatusTooManyRequests, failBody: `{"error":"at most 3 uploads at a time; wait for one to finish"}`}
	rig := startSendFile(t, uploads, nil)
	rig.write(t, "a.txt", []byte("a"))
	rig.write(t, "b.txt", []byte("b"))

	got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"a.txt", "b.txt"}})
	want := "Uploading b.txt failed. The Stoop server is limiting calls: at most 3 uploads at a time; wait for one to finish. Try again later. " +
		"Nothing was posted. Any files already uploaded are attached to nothing; the server's file sweep removes such files after its grace period, when the sweep runs."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	if sent := rig.chat.sent.all(); len(sent) != 0 {
		t.Errorf("sent %v, want nothing", sent)
	}
}

func TestSendFileUploadRefusals(t *testing.T) {
	emailHeld := http.Header{"Stoop-Email": {"required"}}
	cases := []struct {
		status int
		body   string
		header http.Header
		want   string
	}{
		{401, `{"error":"authentication required"}`, nil, "The Stoop server did not accept the token: it is wrong, expired or revoked, or the server no longer accepts it."},
		{403, `{"error":"this token isn't allowed to post messages"}`, nil, "Permission denied: this token isn't allowed to post messages."},
		{403, `{"error":"Add an email address to carry on."}`, emailHeld, "The Stoop server refused the call: Add an email address to carry on."},
		{404, `{"error":"channel not found"}`, nil, "Not found: no channel has this id, or the account can't post in it. Ids come from the list tools."},
		{413, `{"error":"file must be 10 MB or smaller"}`, nil, "The Stoop server refused the call: file must be 10 MB or smaller."},
		{429, `{"error":"at most 3 uploads at a time; wait for one to finish"}`, nil, "The Stoop server is limiting calls: at most 3 uploads at a time; wait for one to finish. Try again later."},
		{507, `{"error":"the server's upload storage is full"}`, nil, "The Stoop server has no room for the file: the server's upload storage is full."},
		{408, `{"error":"the upload stopped arriving; try again"}`, nil, "The upload timed out: the server stopped waiting for it."},
		{500, `{"error":"could not store the file"}`, nil, "The call to the Stoop server failed (unknown): 500 could not store the file."},
		{503, `{"error":"the server can't check your sign-in right now; try again in a moment"}`, nil, "The Stoop server is unavailable: the server can't check your sign-in right now; try again in a moment."},
		{502, ``, nil, "The Stoop server is unavailable: it could not be reached."},
	}
	for _, tc := range cases {
		uploads := &fakeUploads{failAt: 1, failStatus: tc.status, failBody: tc.body, failHeader: tc.header}
		rig := startSendFile(t, uploads, nil)
		rig.write(t, "a.txt", []byte("a"))
		got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"a.txt"}})
		want := "Uploading a.txt failed. " + tc.want + " Nothing was posted."
		if tc.status >= 500 { // the server's answer leaves open whether it stored the file
			want += unattachedNote
		}
		if !got.IsError || got.Text != want {
			t.Errorf("%d: got %+v, want error %q", tc.status, got, want)
		}
		if sent := rig.chat.sent.all(); len(sent) != 0 {
			t.Errorf("%d: sent %v, want nothing", tc.status, sent)
		}
	}
}

func TestSendFileSendMessageFails(t *testing.T) {
	unavailable := connect.NewError(connect.CodeUnavailable, errors.New("connection reset"))
	cases := []struct {
		err    error
		thread string
		want   string
	}{
		{
			connect.NewError(connect.CodePermissionDenied, errors.New("only admins can post in this channel")), "",
			"Permission denied: only admins can post in this channel. Nothing was posted. " +
				"Any files already uploaded are attached to nothing; the server's file sweep removes such files after its grace period, when the sweep runs.",
		},
		{
			unavailable, "",
			"The Stoop server is unavailable: connection reset. The message may or may not have been posted: " +
				"check with read_channel with this channel id before trying again.",
		},
		{
			unavailable, "r1",
			"The Stoop server is unavailable: connection reset. The message may or may not have been posted: " +
				"check with read_thread with this channel and thread id before trying again.",
		},
	}
	for _, tc := range cases {
		rig := startSendFile(t, &fakeUploads{}, tc.err)
		rig.write(t, "a.txt", []byte("a"))
		args := map[string]any{"channel_id": "c1", "paths": []string{"a.txt"}}
		if tc.thread != "" {
			args["thread_id"] = tc.thread
		}
		got := rig.tools.call(t, "send_file", args)
		if !got.IsError || got.Text != tc.want {
			t.Errorf("got %+v, want error %q", got, tc.want)
		}
		if len(rig.uploads.all()) != 1 {
			t.Errorf("want the one upload")
		}
	}
}

func TestSendFileUploadTimesOut(t *testing.T) {
	release := make(chan struct{})
	api := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-release:
		}
	}))
	t.Cleanup(api.Close)
	t.Cleanup(func() { close(release) }) // runs first, so Close has nothing to wait on
	folder := t.TempDir()
	if err := os.WriteFile(filepath.Join(folder, "a.txt"), []byte("a"), 0o600); err != nil {
		t.Fatal(err)
	}
	opened, err := openUploadFolder(folder)
	if err != nil {
		t.Fatal(err)
	}
	defer opened.root.Close() //nolint:errcheck // test
	file, refusal := opened.open("a.txt", 1)
	if refusal != "" {
		t.Fatal(refusal)
	}
	defer file.file.Close() //nolint:errcheck // test

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	_, failure, maybeStored := uploadFile(ctx, NewClients(api.URL, api.Client(), testToken).Files, "c1", file)
	if want := "The call to the Stoop server was cancelled or timed out."; failure != want || !maybeStored {
		t.Errorf("got %q, %v, want %q, may be stored", failure, maybeStored, want)
	}
}

func TestSendFileNeedsWriteAndFolder(t *testing.T) {
	cases := []struct {
		name string
		opts Options
		want bool
	}{
		{"write, no folder", Options{Write: true}, false},
		{"folder, no write", Options{UploadDir: t.TempDir()}, false},
		{"both", Options{Write: true, UploadDir: t.TempDir()}, true},
	}
	for _, tc := range cases {
		tools := startHarness(t, fakes{}, tc.opts)
		listed := map[string]bool{}
		for _, tool := range tools.list(t) {
			listed[tool.Name] = true
		}
		if listed["send_file"] != tc.want {
			t.Errorf("%s: send_file listed = %v, want %v", tc.name, listed["send_file"], tc.want)
		}
		if tc.opts.Write {
			for _, name := range writeToolNames {
				if name != "send_file" && !listed[name] {
					t.Errorf("%s: %s is not listed", tc.name, name)
				}
			}
		}
	}
}

func mapsEqual(got, want map[string][]string) bool {
	if len(got) != len(want) {
		return false
	}
	for key, values := range want {
		if !slices.Equal(got[key], values) {
			return false
		}
	}
	return true
}

func TestSendFileRefusesCaseVariantOnCaseInsensitiveDisk(t *testing.T) {
	rig := startSendFile(t, &fakeUploads{}, nil)
	rig.write(t, "notes.txt", []byte("hello\n"))
	if _, err := os.Stat(filepath.Join(rig.folder, "NOTES.TXT")); err != nil {
		t.Skip("the file system is case-sensitive")
	}
	got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"notes.txt", "NOTES.TXT"}})
	if want := "Path 2 names the same file as an earlier one: list each file once. Nothing was sent."; !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	rig.wantNothingSent(t)
}

func TestSendFileSymlinksToOutsideHiddenOrEmpty(t *testing.T) {
	rig := startSendFile(t, &fakeUploads{}, nil)
	outside := t.TempDir()
	for name, data := range map[string][]byte{".secret": []byte("key"), "empty.txt": nil} {
		if err := os.WriteFile(filepath.Join(outside, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(filepath.Join(outside, name), filepath.Join(rig.folder, "to-"+strings.TrimPrefix(name, "."))); err != nil {
			t.Fatal(err)
		}
	}
	want := "Path 1 is not a file in the upload folder: paths are relative to it, e.g. report.pdf or photos/cat.png. Nothing was sent."
	for _, given := range []string{"to-secret", "to-empty.txt"} {
		got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{given}})
		if !got.IsError || got.Text != want {
			t.Errorf("%s: got %+v, want error %q", given, got, want)
		}
	}
	rig.wantNothingSent(t)
}

// TestSendFileOpensThroughTheRoot swaps a checked file for a symlink to
// an outside file and fools the stat check too: only the root stops it.
func TestSendFileOpensThroughTheRoot(t *testing.T) {
	folder := t.TempDir()
	inside := filepath.Join(folder, "a.txt")
	if err := os.WriteFile(inside, []byte("a"), 0o600); err != nil {
		t.Fatal(err)
	}
	secret := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(secret, []byte("key"), 0o600); err != nil {
		t.Fatal(err)
	}
	opened, err := openUploadFolder(folder)
	if err != nil {
		t.Fatal(err)
	}
	defer opened.root.Close() //nolint:errcheck // test
	_, realRel, _, refusal := opened.check("a.txt", 1)
	if refusal != "" {
		t.Fatal(refusal)
	}
	if err := os.Remove(inside); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, inside); err != nil {
		t.Fatal(err)
	}
	outsideInfo, err := os.Stat(secret)
	if err != nil {
		t.Fatal(err)
	}
	if file, _, ok := opened.openChecked(realRel, outsideInfo); ok {
		_ = file.Close()
		t.Fatal("opened a file outside the folder")
	}
}

// fileUploads is a Files client against a fake upload server, and a
// picked file a.txt in a fresh folder.
func fileUploads(t *testing.T) (Files, *fakeUploads, *picked, string) {
	t.Helper()
	uploads := &fakeUploads{}
	api := httptest.NewServer(uploads)
	t.Cleanup(api.Close)
	folder := t.TempDir()
	if err := os.WriteFile(filepath.Join(folder, "a.txt"), []byte("hello world"), 0o600); err != nil {
		t.Fatal(err)
	}
	opened, err := openUploadFolder(folder)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = opened.root.Close() })
	file, refusal := opened.open("a.txt", 1)
	if refusal != "" {
		t.Fatal(refusal)
	}
	t.Cleanup(func() { _ = file.file.Close() })
	return NewClients(api.URL, api.Client(), testToken).Files, uploads, file, folder
}

func TestSendFileReadErrorShowsNoPath(t *testing.T) {
	files, _, file, folder := fileUploads(t)
	_ = file.file.Close()
	_, failure, maybeStored := uploadFile(context.Background(), files, "c1", file)
	if want := "a.txt could not be read."; failure != want || maybeStored {
		t.Errorf("got %q, %v, want %q", failure, maybeStored, want)
	}
	if strings.Contains(failure, folder) || strings.Contains(failure, filepath.Base(folder)) {
		t.Errorf("the answer shows the folder: %q", failure)
	}
}

func TestSendFileRefusesAFileThatShrank(t *testing.T) {
	files, uploads, file, folder := fileUploads(t)
	if err := os.Truncate(filepath.Join(folder, "a.txt"), 3); err != nil {
		t.Fatal(err)
	}
	_, failure, maybeStored := uploadFile(context.Background(), files, "c1", file)
	if want := "a.txt changed size while it was being sent."; failure != want || maybeStored {
		t.Errorf("got %q, %v, want %q", failure, maybeStored, want)
	}
	if got := uploads.all(); len(got) != 0 {
		t.Errorf("the server took %d uploads, want none", len(got))
	}
}

// TestSendFileFolderResolvedAsTheSystemReadsIt: a/link points at
// b/child, so a/link/../uploads is b/uploads to the file system, though
// its text tidies to a/uploads.
func TestSendFileFolderResolvedAsTheSystemReadsIt(t *testing.T) {
	base := t.TempDir()
	for _, dir := range []string{"a/uploads", "b/child", "b/uploads"} {
		if err := os.MkdirAll(filepath.Join(base, dir), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(filepath.Join(base, "b", "child"), filepath.Join(base, "a", "link")); err != nil {
		t.Fatal(err)
	}
	for rel, data := range map[string]string{"a/uploads/only-a.txt": "a", "b/uploads/only-b.txt": "b"} {
		if err := os.WriteFile(filepath.Join(base, rel), []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	uploads := &fakeUploads{}
	chat := sendChat{sent: &received[*chatv1.SendMessageRequest]{}}
	dir := base + "/a/link/../uploads"
	tools := startHarness(t, fakes{Chat: chat, Files: uploads}, Options{Write: true, UploadDir: dir})

	got := tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"only-a.txt"}})
	if !got.IsError || !strings.HasPrefix(got.Text, "Path 1 is not a file in the upload folder") {
		t.Errorf("only-a.txt: got %+v, want the refusal", got)
	}
	if len(uploads.all()) != 0 {
		t.Fatal("a file from a/uploads was sent")
	}
	if got := tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"only-b.txt"}}); got.IsError {
		t.Errorf("only-b.txt: %s", got.Text)
	}
	if sent := uploads.all(); len(sent) != 1 || string(sent[0].data) != "b" {
		t.Errorf("sent %v, want only-b.txt", sent)
	}
}

// TestSendFileFolderNameEndingInSpace: "share " is served, not "share".
func TestSendFileFolderNameEndingInSpace(t *testing.T) {
	base := t.TempDir()
	for dir, file := range map[string]string{"share ": "spaced.txt", "share": "plain.txt"} {
		if err := os.Mkdir(filepath.Join(base, dir), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(base, dir, file), []byte(file), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	uploads := &fakeUploads{}
	chat := sendChat{sent: &received[*chatv1.SendMessageRequest]{}}
	tools := startHarness(t, fakes{Chat: chat, Files: uploads}, Options{Write: true, UploadDir: filepath.Join(base, "share ")})

	if got := tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"plain.txt"}}); !got.IsError {
		t.Errorf("plain.txt from the other folder was sent: %s", got.Text)
	}
	if got := tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"spaced.txt"}}); got.IsError {
		t.Errorf("spaced.txt: %s", got.Text)
	}
	if sent := uploads.all(); len(sent) != 1 || string(sent[0].data) != "spaced.txt" {
		t.Errorf("sent %v, want only spaced.txt", sent)
	}
}

// TestSendFileRefusesDotDot: with shortcut pointing at nested/child,
// shortcut/../report.txt is nested/report.txt to the system but
// report.txt as tidied text. ".." is refused outright, symlink or not.
func TestSendFileRefusesDotDot(t *testing.T) {
	rig := startSendFile(t, &fakeUploads{}, nil)
	rig.write(t, "report.txt", []byte("top"))
	rig.write(t, "nested/report.txt", []byte("nested"))
	rig.write(t, "nested/child/inner.txt", []byte("inner"))
	rig.write(t, "b.txt", []byte("b"))
	if err := os.MkdirAll(filepath.Join(rig.folder, "a"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(rig.folder, "nested", "child"), filepath.Join(rig.folder, "shortcut")); err != nil {
		t.Fatal(err)
	}
	realFolder, err := filepath.EvalSymlinks(rig.folder)
	if err != nil {
		t.Fatal(err)
	}
	want := "Path 1 is not a file in the upload folder: paths are relative to it, e.g. report.pdf or photos/cat.png. Nothing was sent."
	for _, given := range []string{
		"shortcut/../report.txt",
		"a/../b.txt",
		"./a/../b.txt",
		realFolder + "/shortcut/../report.txt",
		realFolder + "/a/../b.txt",
	} {
		got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{given}})
		if !got.IsError || got.Text != want {
			t.Errorf("%q: got %+v, want error %q", given, got, want)
		}
	}
	rig.wantNothingSent(t)

	// Through the inside symlink without "..", as before.
	if got := rig.tools.call(t, "send_file", map[string]any{"channel_id": "c1", "paths": []string{"shortcut/inner.txt"}}); got.IsError {
		t.Fatalf("shortcut/inner.txt: %s", got.Text)
	}
	if sent := rig.uploads.all(); len(sent) != 1 || string(sent[0].data) != "inner" {
		t.Errorf("sent %v, want inner.txt", sent)
	}
}
