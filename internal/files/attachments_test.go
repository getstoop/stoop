package files_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/getstoop/stoop/internal/files"
)

// upload posts a multipart form as the given test user and returns the
// status and decoded JSON body.
func (f *fixture) upload(t *testing.T, user, channelID, filename string, body []byte) (int, map[string]any) {
	t.Helper()
	return f.uploadWith(t, user, channelID, filename, body, nil)
}

// uploadWith is upload with more form fields beside the file.
func (f *fixture) uploadWith(t *testing.T, user, channelID, filename string, body []byte, fields map[string]string) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	if channelID != "" {
		_ = w.WriteField("channel_id", channelID)
	}
	for name, value := range fields {
		_ = w.WriteField(name, value)
	}
	part, err := w.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write(body)
	_ = w.Close()
	req := httptest.NewRequest(http.MethodPost, "/files/upload", &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	if user != "" {
		req.Header.Set("X-Test-User", user)
	}
	rec := httptest.NewRecorder()
	f.svc.UploadHandler().ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestUploadAttachmentStoresAsSent(t *testing.T) {
	f := setup(t)
	ch := f.spaces.channelID
	text := []byte("hello, this is a plain text file\n")
	status, body := f.upload(t, "member", ch, "../../notes.txt", text)
	if status != http.StatusCreated {
		t.Fatalf("status %d: %v", status, body)
	}
	id, _ := body["id"].(string)
	if _, err := uuid.Parse(id); err != nil {
		t.Fatalf("id %q: %v", id, err)
	}
	if body["name"] != "notes.txt" {
		t.Errorf("name = %v, want the sanitised basename", body["name"])
	}
	if ct, _ := body["contentType"].(string); !strings.HasPrefix(ct, "text/plain") {
		t.Errorf("contentType = %v, want sniffed text/plain", ct)
	}
	if body["size"] != float64(len(text)) {
		t.Errorf("size = %v", body["size"])
	}
	if !f.blobExists(t, "attachment/"+id) {
		t.Fatal("blob missing")
	}

	// Served as a download (not raster), members only, bytes untouched.
	res := f.get(t, id, "member")
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET as member: %d", res.StatusCode)
	}
	if cd := res.Header.Get("Content-Disposition"); !strings.HasPrefix(cd, "attachment") {
		t.Errorf("Content-Disposition = %q", cd)
	}
	got, _ := io.ReadAll(res.Body)
	if !bytes.Equal(got, text) {
		t.Error("served bytes differ from the upload")
	}
	if got := f.get(t, id, "other").StatusCode; got != http.StatusForbidden {
		t.Errorf("GET as non-member: %d", got)
	}

	// The port sees it, and deletion removes row and blob.
	infos, err := f.svc.GetFiles(context.Background(), []string{id, uuid.NewString()})
	if err != nil || len(infos) != 1 || infos[0].Kind != files.KindAttachment || infos[0].SpaceID != f.space || infos[0].OwnerID != f.member {
		t.Fatalf("GetFiles: %v %+v", err, infos)
	}
	if err := f.svc.DeleteFiles(context.Background(), []string{id}); err != nil {
		t.Fatal(err)
	}
	if f.blobExists(t, "attachment/"+id) {
		t.Error("blob still present after DeleteFiles")
	}
	if got := f.get(t, id, "member").StatusCode; got != http.StatusNotFound {
		t.Errorf("GET after delete: %d", got)
	}
}

func TestUploadAttachmentTakesTheNameField(t *testing.T) {
	fixture := setup(t)
	channelID := fixture.spaces.channelID
	text := []byte("hello\n")
	cases := []struct {
		name     string
		filename string
		fields   map[string]string
		want     string
	}{
		{"the name in place of an encoded filename", "Voice%20clip%202026-11-29%2000.36.m4a",
			map[string]string{"name": "Voice clip 2026-11-29 00.36.m4a"}, "Voice clip 2026-11-29 00.36.m4a"},
		{"cleaned as a filename is", "a.txt", map[string]string{"name": "../../se\x00cret\\notes.txt "}, "notes.txt"},
		{"capped as a filename is", "a.txt", map[string]string{"name": strings.Repeat("é", 400)}, strings.Repeat("é", 200)},
		{"an empty name leaves the filename", "kept.txt", map[string]string{"name": "  "}, "kept.txt"},
		{"no name leaves the filename, undecoded", "100%20done.txt", nil, "100%20done.txt"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			status, body := fixture.uploadWith(t, "member", channelID, tc.filename, text, tc.fields)
			if status != http.StatusCreated {
				t.Fatalf("status %d: %v", status, body)
			}
			if body["name"] != tc.want {
				t.Errorf("name = %q, want %q", body["name"], tc.want)
			}
		})
	}
}

func TestUploadAttachmentSniffsImagesAndSVG(t *testing.T) {
	f := setup(t)
	ch := f.spaces.channelID
	// A PNG named .txt is still an image (rendered inline)…
	_, body := f.upload(t, "member", ch, "photo.txt", pngBytes(t, 8, 8))
	if body["contentType"] != "image/png" {
		t.Errorf("png: contentType = %v", body["contentType"])
	}
	if cd := f.get(t, body["id"].(string), "member").Header.Get("Content-Disposition"); cd != "inline" {
		t.Errorf("png disposition = %q", cd)
	}
	// …and an SVG named .png is never inline.
	svg := []byte(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)
	_, body = f.upload(t, "member", ch, "logo.png", svg)
	ct, _ := body["contentType"].(string)
	if strings.HasPrefix(ct, "image/") && ct != "image/svg+xml" {
		t.Errorf("svg sniffed as raster: %q", ct)
	}
	res := f.get(t, body["id"].(string), "member")
	if cd := res.Header.Get("Content-Disposition"); !strings.HasPrefix(cd, "attachment") {
		t.Errorf("svg disposition = %q (content-type %q)", cd, res.Header.Get("Content-Type"))
	}
}

// An image's size is read from its header at upload, turned by its EXIF
// orientation; anything else, or an image that won't measure, is stored
// all the same with no size.
func TestUploadAttachmentMeasuresImages(t *testing.T) {
	fixture := setup(t)
	ch := fixture.spaces.channelID
	// A phone's portrait photo: stored 40×30 with "rotate 90° clockwise".
	portrait := files.JPEGWithOrientation(t, 40, 30, 6)
	cases := []struct {
		name          string
		body          []byte
		width, height int32
	}{
		{"portrait.jpg", portrait, 30, 40},
		{"landscape.png", pngBytes(t, 8, 6), 8, 6},
		{"notes.txt", []byte("not an image\n"), 0, 0},
		// JPEG's magic and nothing after it: sniffed as one, unmeasurable.
		{"broken.jpg", []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00}, 0, 0},
	}
	for _, tc := range cases {
		status, body := fixture.upload(t, "member", ch, tc.name, tc.body)
		if status != http.StatusCreated {
			t.Fatalf("%s: status %d: %v", tc.name, status, body)
		}
		infos, err := fixture.svc.GetFiles(context.Background(), []string{body["id"].(string)})
		if err != nil || len(infos) != 1 {
			t.Fatalf("%s: GetFiles: %v %+v", tc.name, err, infos)
		}
		if infos[0].Width != tc.width || infos[0].Height != tc.height {
			t.Errorf("%s: %d×%d, want %d×%d", tc.name, infos[0].Width, infos[0].Height, tc.width, tc.height)
		}
	}
}

func TestUploadAttachmentRejects(t *testing.T) {
	f := setup(t)
	ch := f.spaces.channelID
	cases := []struct {
		name    string
		user    string
		channel string
		file    []byte
		want    int
	}{
		{"signed out", "", ch, []byte("x"), http.StatusUnauthorized},
		{"non-member", "other", ch, []byte("x"), http.StatusForbidden},
		{"unknown channel", "member", uuid.NewString(), []byte("x"), http.StatusNotFound},
		{"missing channel", "member", "", []byte("x"), http.StatusBadRequest},
		{"empty file", "member", ch, nil, http.StatusBadRequest},
		{"oversize", "member", ch, make([]byte, files.MaxMultipartBytes+1), http.StatusRequestEntityTooLarge},
	}
	for _, c := range cases {
		status, body := f.upload(t, c.user, c.channel, "f.bin", c.file)
		if status != c.want {
			t.Errorf("%s: status %d, want %d (%v)", c.name, status, c.want, body)
		}
		if body["error"] == nil {
			t.Errorf("%s: no error message in body", c.name)
		}
	}
	entries, _ := os.ReadDir(filepath.Join(f.store.Root(), "attachment"))
	if len(entries) != 0 {
		t.Errorf("rejected uploads left %d blobs", len(entries))
	}
}

// The operator's per-file cap is enforced and reported in the message. A
// cap above what one request may carry does not raise that: the bigger
// file is for the chunked path (TestUploadCap).
func TestUploadAttachmentPerFileLimit(t *testing.T) {
	f := setup(t)
	ch := f.spaces.channelID
	f.svc.UsePolicy(fakePolicy{maxUpload: 4 << 20})

	status, body := f.upload(t, "member", ch, "big.bin", make([]byte, (4<<20)+1))
	if status != http.StatusRequestEntityTooLarge {
		t.Errorf("over the limit: status %d, want %d (%v)", status, http.StatusRequestEntityTooLarge, body)
	}
	if msg, _ := body["error"].(string); !strings.Contains(msg, "4 MB") {
		t.Errorf("error names the wrong limit: %q", msg)
	}
	if status, body := f.upload(t, "member", ch, "ok.bin", make([]byte, 1<<20)); status != http.StatusCreated {
		t.Errorf("under the limit: status %d (%v)", status, body)
	}

	f.svc.UsePolicy(fakePolicy{maxUpload: 200 << 20})
	status, body = f.upload(t, "member", ch, "huge.bin", make([]byte, files.MaxMultipartBytes+1))
	if status != http.StatusRequestEntityTooLarge {
		t.Errorf("past one request's bound: status %d, want %d (%v)", status, http.StatusRequestEntityTooLarge, body)
	}
	if msg, _ := body["error"].(string); msg != "file must be 100 MB or smaller" {
		t.Errorf("past one request's bound: %q", msg)
	}
}

// A request whose declared length is over the bound is refused before
// any of its body is read; one that declares none is cut off as it
// arrives.
func TestUploadAttachmentRefusesByLength(t *testing.T) {
	fixture := setup(t)
	fixture.svc.UsePolicy(fakePolicy{maxUpload: 1 << 20})
	send := func(length int64) (int, map[string]any, int) {
		var form bytes.Buffer
		writer := multipart.NewWriter(&form)
		_ = writer.WriteField("channel_id", fixture.spaces.channelID)
		part, err := writer.CreateFormFile("file", "big.bin")
		if err != nil {
			t.Fatal(err)
		}
		_, _ = part.Write(make([]byte, 2<<20))
		_ = writer.Close()
		body := &watchedReader{data: bytes.NewReader(form.Bytes())}
		request := httptest.NewRequest(http.MethodPost, "/files/upload", body)
		request.ContentLength = length
		request.Header.Set("Content-Type", writer.FormDataContentType())
		request.Header.Set("X-Test-User", "member")
		recorder := httptest.NewRecorder()
		fixture.svc.UploadHandler().ServeHTTP(recorder, request)
		var answer map[string]any
		_ = json.Unmarshal(recorder.Body.Bytes(), &answer)
		return recorder.Code, answer, body.reads
	}

	status, answer, reads := send(300 << 20)
	if status != http.StatusRequestEntityTooLarge || answer["error"] != "file must be 1 MB or smaller" {
		t.Errorf("a declared 300 MB: %d %v", status, answer)
	}
	if reads != 0 {
		t.Errorf("a declared 300 MB: the body was read %d times", reads)
	}
	// No length given: the reader's own limit still ends it.
	status, answer, reads = send(-1)
	if status != http.StatusRequestEntityTooLarge || answer["error"] != "file must be 1 MB or smaller" {
		t.Errorf("no declared length: %d %v", status, answer)
	}
	if reads == 0 {
		t.Error("no declared length: the body was never read")
	}
	entries, _ := os.ReadDir(filepath.Join(fixture.store.Root(), "attachment"))
	if len(entries) != 0 {
		t.Errorf("refused uploads left %d blobs", len(entries))
	}
}
