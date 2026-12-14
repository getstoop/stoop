package mcptools

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// servedFile is what the fake download handler answers for one id.
type servedFile struct {
	status      int
	contentType string
	body        []byte
	header      map[string]string
}

// filesFake serves files by id and records the paths asked for.
type filesFake struct {
	files map[string]servedFile

	mu        sync.Mutex
	requested []string
}

func (fake *filesFake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	fake.mu.Lock()
	fake.requested = append(fake.requested, r.URL.Path)
	fake.mu.Unlock()
	file, ok := fake.files[r.PathValue("id")]
	if !ok {
		http.NotFound(w, r)
		return
	}
	for key, value := range file.header {
		w.Header().Set(key, value)
	}
	if file.status != 0 && file.status != http.StatusOK {
		http.Error(w, string(file.body), file.status)
		return
	}
	w.Header().Set("Content-Type", file.contentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(file.body)))
	_, _ = w.Write(file.body)
}

func (fake *filesFake) paths() []string {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	return append([]string(nil), fake.requested...)
}

func testPNG(t *testing.T) []byte {
	t.Helper()
	var out bytes.Buffer
	if err := png.Encode(&out, image.NewRGBA(image.Rect(0, 0, 3, 2))); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func wantRefusal(t *testing.T, got toolCall, want string) {
	t.Helper()
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	if len(got.Images) != 0 {
		t.Errorf("a refusal returned %d images", len(got.Images))
	}
}

func TestViewAttachmentPNG(t *testing.T) {
	picture := testPNG(t)
	files := &filesFake{files: map[string]servedFile{"f1": {contentType: "image/png", body: picture}}}
	tools := startHarness(t, fakes{Files: files}, Options{})

	got := tools.call(t, "view_attachment", map[string]any{"attachment_id": "f1"})
	wantText(t, got, "Attachment f1 · image/png · 3×2 px · "+strconv.Itoa(len(picture))+" bytes")
	if len(got.Images) != 1 || got.Images[0].MIMEType != "image/png" || !bytes.Equal(got.Images[0].Data, picture) {
		t.Fatalf("images = %+v", got.Images)
	}
	if auth := tools.lastAuthorization(); auth != "Bearer "+testToken {
		t.Errorf("Authorization = %q", auth)
	}
	if paths := files.paths(); len(paths) != 1 || paths[0] != "/files/f1" {
		t.Errorf("paths = %v", paths)
	}
}

// A smaller copy is just another file id.
func TestViewAttachmentSmallerCopy(t *testing.T) {
	picture := testPNG(t)
	files := &filesFake{files: map[string]servedFile{"t1": {contentType: "image/png", body: picture}}}
	tools := startHarness(t, fakes{Files: files}, Options{})

	got := tools.call(t, "view_attachment", map[string]any{"attachment_id": "t1"})
	wantText(t, got, "Attachment t1 · image/png · 3×2 px · "+strconv.Itoa(len(picture))+" bytes")
	if len(got.Images) != 1 {
		t.Fatalf("images = %+v", got.Images)
	}
	if paths := files.paths(); len(paths) != 1 || paths[0] != "/files/t1" {
		t.Errorf("paths = %v", paths)
	}
}

func TestViewAttachmentRefusesNonImages(t *testing.T) {
	files := &filesFake{files: map[string]servedFile{
		"pdf":  {contentType: "application/pdf", body: []byte("%PDF-1.4 plan")},
		"txt":  {contentType: "text/plain; charset=utf-8", body: []byte("notes")},
		"html": {contentType: "text/html; charset=utf-8", body: []byte("<html><script>x</script></html>")},
		// The response's Content-Type is checked against the bytes: these
		// are HTML, served as image/png.
		"liar": {contentType: "image/png", body: []byte("<html><script>x</script></html>")},
		// A PNG signature, then garbage: it sniffs as a PNG but won't read.
		"broken": {contentType: "image/png", body: append([]byte("\x89PNG\r\n\x1a\n"), "not a header"...)},
		"gif":    {contentType: "image/gif", body: []byte("GIF89a")},
	}}
	tools := startHarness(t, fakes{Files: files}, Options{})

	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": "pdf"}),
		"Only images can be viewed (PNG, JPEG, GIF or WebP): this file is application/pdf, 13 bytes.")
	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": "txt"}),
		"Only images can be viewed (PNG, JPEG, GIF or WebP): this file is text/plain, 5 bytes.")
	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": "html"}),
		"Only images can be viewed (PNG, JPEG, GIF or WebP): this file is text/html, 31 bytes.")
	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": "liar"}),
		"The server says this file is image/png but its bytes are not, so it is not shown.")
	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": "broken"}),
		"The file is not a readable image: its image/png header is damaged, so it is not shown.")
	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": "gif"}),
		"The file is not a readable image: its image/gif header is damaged, so it is not shown.")
}

func TestViewAttachmentTooLargeKnownSize(t *testing.T) {
	tools := startHarness(t, fakes{Files: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Content-Length", strconv.Itoa(6<<20))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(make([]byte, 16))
	})}, Options{})

	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": "big"}),
		"The image is too large to view: it is 6.0 MB, over the 5 MB limit. If its attachment lists a smaller copy, view that id instead.")
}

func TestViewAttachmentTooLargeUnknownSize(t *testing.T) {
	tools := startHarness(t, fakes{Files: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		// No Content-Length: the size shows only while reading.
		w.Header().Set("Content-Type", "image/png")
		w.WriteHeader(http.StatusOK)
		chunk := make([]byte, 1<<20)
		for range 7 {
			if _, err := w.Write(chunk); err != nil {
				return
			}
			w.(http.Flusher).Flush()
		}
	})}, Options{})

	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": "big"}),
		"The image is too large to view: it is over the 5 MB limit. If its attachment lists a smaller copy, view that id instead.")
}

// countingReader is an endless stream that counts what was read from it.
type countingReader struct{ read int }

func (counter *countingReader) Read(buf []byte) (int, error) {
	counter.read += len(buf)
	return len(buf), nil
}

func TestReadCappedStopsAtTheCap(t *testing.T) {
	stream := &countingReader{}
	if _, err := readCapped(stream); err != errOverCap {
		t.Fatalf("err = %v", err)
	}
	if stream.read != maxImageBytes+1 {
		t.Errorf("read %d bytes, want %d", stream.read, maxImageBytes+1)
	}
	data, err := readCapped(io.LimitReader(&countingReader{}, maxImageBytes))
	if err != nil || len(data) != maxImageBytes {
		t.Errorf("exactly the cap: %d bytes, %v", len(data), err)
	}
}

func TestViewAttachmentRefusals(t *testing.T) {
	files := &filesFake{files: map[string]servedFile{
		"old":    {status: http.StatusGone, body: []byte("this attachment has expired")},
		"theirs": {status: http.StatusForbidden, body: []byte("forbidden")},
		"held": {status: http.StatusForbidden, body: []byte("Add an email address to carry on."),
			header: map[string]string{"Stoop-Email": "required"}},
		"down":  {status: http.StatusServiceUnavailable, body: []byte("the server can't check your sign-in right now; try again in a moment")},
		"bad":   {status: http.StatusInternalServerError, body: []byte("internal error")},
		"nokey": {status: http.StatusUnauthorized, body: []byte("authentication required")},
	}}
	tools := startHarness(t, fakes{Files: files}, Options{})

	cases := map[string]string{
		"gone":   "Not found: no file has this id. Ids come from the list tools.",
		"old":    "The attachment has expired: the server's retention setting deleted the file.",
		"theirs": "Permission denied: the token or its account may not read where this file was posted.",
		"held":   "The Stoop server refused the call: Add an email address to carry on.",
		"down":   "The Stoop server is unavailable: the server can't check your sign-in right now; try again in a moment.",
		"bad":    "The call to the Stoop server failed (unknown): 500 internal error.",
		"nokey":  "The Stoop server did not accept the token: it is wrong, expired or revoked, or the server no longer accepts it.",
	}
	for id, want := range cases {
		wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": id}), want)
	}
}

func TestViewAttachmentChecksIDs(t *testing.T) {
	files := &filesFake{}
	tools := startHarness(t, fakes{Files: files}, Options{})
	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": ""}),
		"attachment_id is required: take it from a message's attachments in read_channel, read_thread or search_messages.")
	wantRefusal(t, tools.call(t, "view_attachment", map[string]any{"attachment_id": "../api"}),
		"That is not an attachment id: take one from a message's attachments in read_channel, read_thread or search_messages.")
	if paths := files.paths(); len(paths) != 0 {
		t.Errorf("paths = %v", paths)
	}
}

func TestViewAttachmentUnreachableServer(t *testing.T) {
	gone := httptest.NewServer(http.NotFoundHandler())
	gone.Close()
	files := NewClients(gone.URL, gone.Client(), testToken).Files
	got := viewFile(context.Background(), files, "f1")
	text := got.Content[0].(*mcp.TextContent).Text
	if !got.IsError || !strings.HasPrefix(text, "The Stoop server is unavailable: ") || strings.Contains(text, testToken) {
		t.Errorf("got %q", text)
	}
}

// A base URL with a trailing slash still downloads from /files/{id}.
func TestFilesTrimsTheBaseURL(t *testing.T) {
	var path string
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path = r.URL.Path
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(api.Close)
	resp, err := NewClients(api.URL+"/", api.Client(), testToken).Files.Get(context.Background(), "/files/f1")
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if path != "/files/f1" || resp.StatusCode != http.StatusNoContent {
		t.Errorf("path %q, status %d", path, resp.StatusCode)
	}
}

func TestMediaType(t *testing.T) {
	cases := map[string]string{
		"image/png":                 "image/png",
		"Text/Plain; charset=utf-8": "text/plain",
		"image/png; x":              "image/png",
		"not a type":                "not a type",
		"":                          "",
	}
	for raw, want := range cases {
		if got := mediaType(raw); got != want {
			t.Errorf("mediaType(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestByteSize(t *testing.T) {
	cases := map[int64]string{
		812:          "812 bytes",
		12 << 10:     "12 KB",
		1<<20 - 1<<9: "1.0 MB",
		1<<20 - 1:    "1.0 MB",
		1<<20 - 513:  "1023 KB",
		4404019:      "4.2 MB",
	}
	for size, want := range cases {
		if got := byteSize(size); got != want {
			t.Errorf("byteSize(%d) = %q, want %q", size, got, want)
		}
	}
}

// A JPEG's stored size may be its displayed size turned, so none is given.
func TestViewAttachmentJPEGHasNoPixelSize(t *testing.T) {
	var picture bytes.Buffer
	if err := jpeg.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 3, 2)), nil); err != nil {
		t.Fatal(err)
	}
	files := &filesFake{files: map[string]servedFile{"j1": {contentType: "image/jpeg", body: picture.Bytes()}}}
	tools := startHarness(t, fakes{Files: files}, Options{})
	got := tools.call(t, "view_attachment", map[string]any{"attachment_id": "j1"})
	wantText(t, got, "Attachment j1 · image/jpeg · "+strconv.Itoa(picture.Len())+" bytes")
	if len(got.Images) != 1 || got.Images[0].MIMEType != "image/jpeg" {
		t.Errorf("images = %+v", got.Images)
	}
}
