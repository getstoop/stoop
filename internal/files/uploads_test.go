package files_test

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/blob"
	"github.com/getstoop/stoop/internal/files"
)

// Chunked uploads: POST /files/uploads, then PUT parts in order, with GET
// for the count and DELETE to cancel.

// uploads routes a request to the four handlers, as internal/app does.
func (f *fixture) uploads(request *http.Request) (int, map[string]any) {
	mux := http.NewServeMux()
	mux.Handle("POST /files/uploads", f.svc.CreateUploadHandler())
	mux.Handle("PUT /files/uploads/{id}", f.svc.UploadPartHandler())
	mux.Handle("GET /files/uploads/{id}", f.svc.UploadStatusHandler())
	mux.Handle("DELETE /files/uploads/{id}", f.svc.CancelUploadHandler())
	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, request)
	var out map[string]any
	_ = json.Unmarshal(recorder.Body.Bytes(), &out)
	return recorder.Code, out
}

func (f *fixture) uploadsAs(method, path, user string, body io.Reader) (int, map[string]any) {
	request := httptest.NewRequest(method, path, body)
	if user != "" {
		request.Header.Set("X-Test-User", user)
	}
	return f.uploads(request)
}

// createUpload starts an upload with the given JSON fields.
func (f *fixture) createUpload(user string, fields map[string]any) (int, map[string]any) {
	body, _ := json.Marshal(fields)
	return f.uploadsAs(http.MethodPost, "/files/uploads", user, bytes.NewReader(body))
}

// startUpload starts member's upload of size bytes and returns its id.
func (f *fixture) startUpload(t *testing.T, name string, size int) string {
	t.Helper()
	status, body := f.createUpload("member", map[string]any{"channelId": f.spaces.channelID, "name": name, "size": size})
	if status != http.StatusCreated || body["received"] != float64(0) {
		t.Fatalf("create upload: %d %v", status, body)
	}
	return body["id"].(string)
}

func (f *fixture) putPart(user, id string, offset int, part []byte) (int, map[string]any) {
	return f.uploadsAs(http.MethodPut, fmt.Sprintf("/files/uploads/%s?offset=%d", id, offset), user, bytes.NewReader(part))
}

// sendInParts uploads data as member in parts of partSize and returns the
// last answer.
func (f *fixture) sendInParts(t *testing.T, id string, data []byte, partSize int) (int, map[string]any) {
	t.Helper()
	for offset := 0; ; offset += partSize {
		end := min(offset+partSize, len(data))
		status, body := f.putPart("member", id, offset, data[offset:end])
		if end == len(data) {
			return status, body
		}
		if status != http.StatusOK || body["received"] != float64(end) {
			t.Fatalf("part at %d: %d %v", offset, status, body)
		}
	}
}

// attachmentRow is everything a finished attachment's row says that an
// upload decides.
type attachmentRow struct {
	Pending          bool
	ContentType      string
	Size             int64
	Sha256           []byte
	StorageKey       string
	Name             string
	OwnerID          string
	SpaceID          *string
	PrivateChannelID *string
	Width, Height    *int32
	Clip             *string
	DurationMs       *int32
	Waveform         []byte
}

func (f *fixture) attachmentRow(t *testing.T, id string) attachmentRow {
	t.Helper()
	var row attachmentRow
	err := f.pool.QueryRow(context.Background(), `SELECT pending, content_type, size, sha256, storage_key, name,
		owner_id, space_id, private_channel_id, width, height, clip, duration_ms, waveform FROM files WHERE id = $1`, id).Scan(
		&row.Pending, &row.ContentType, &row.Size, &row.Sha256, &row.StorageKey, &row.Name,
		&row.OwnerID, &row.SpaceID, &row.PrivateChannelID, &row.Width, &row.Height, &row.Clip, &row.DurationMs, &row.Waveform)
	if err != nil {
		t.Fatal(err)
	}
	return row
}

func (f *fixture) blobBytes(t *testing.T, key string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(f.store.Root(), filepath.FromSlash(key)))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

// patterned is size bytes that differ from part to part.
func patterned(size int) []byte {
	data := make([]byte, size)
	for index := range data {
		data[index] = byte(index*7 + index/251)
	}
	return data
}

func TestChunkedUploadCreatesPartsAndFinishes(t *testing.T) {
	fixture := setup(t)
	data := patterned(2500)
	id := fixture.startUpload(t, "../../big.bin", len(data))

	// Unfinished: reserved against the quota, never served, not claimable.
	row := fixture.attachmentRow(t, id)
	if !row.Pending || row.Size != int64(len(data)) || row.ContentType != "application/octet-stream" ||
		len(row.Sha256) != 0 || row.StorageKey != "attachment/"+id || row.Name != "big.bin" {
		t.Errorf("pending row: %+v", row)
	}
	if fixture.blobExists(t, "attachment/"+id) {
		t.Error("a blob exists before the first part")
	}
	if status, body := fixture.putPart("member", id, 0, data[:1000]); status != http.StatusOK || body["received"] != float64(1000) {
		t.Fatalf("first part: %d %v", status, body)
	}
	if got := fixture.get(t, id, "member").StatusCode; got != http.StatusNotFound {
		t.Errorf("download while unfinished: %d, want 404", got)
	}
	infos, err := fixture.svc.GetFiles(context.Background(), []string{id})
	if err != nil || len(infos) != 1 || !infos[0].Pending {
		t.Errorf("GetFiles while unfinished: %v %+v", err, infos)
	}
	if status, body := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+id, "member", nil); status != http.StatusOK ||
		body["received"] != float64(1000) || body["size"] != float64(len(data)) || body["file"] != nil {
		t.Errorf("status while unfinished: %d %v", status, body)
	}

	if status, body := fixture.putPart("member", id, 1000, data[1000:2000]); status != http.StatusOK || body["received"] != float64(2000) {
		t.Fatalf("second part: %d %v", status, body)
	}
	status, body := fixture.putPart("member", id, 2000, data[2000:])
	if status != http.StatusCreated || body["id"] != id || body["name"] != "big.bin" ||
		body["contentType"] != "application/octet-stream" || body["size"] != float64(len(data)) {
		t.Fatalf("last part: %d %v", status, body)
	}
	row = fixture.attachmentRow(t, id)
	sum := sha256.Sum256(data)
	if row.Pending || !bytes.Equal(row.Sha256, sum[:]) || row.Size != int64(len(data)) {
		t.Errorf("finished row: %+v", row)
	}
	res := fixture.get(t, id, "member")
	served, _ := io.ReadAll(res.Body)
	if res.StatusCode != http.StatusOK || !bytes.Equal(served, data) {
		t.Errorf("download after finishing: %d, %d bytes", res.StatusCode, len(served))
	}
}

// A file sent in parts ends as the row a multipart upload of the same
// bytes makes, with the same thumbnail job queued.
func TestChunkedUploadMatchesMultipart(t *testing.T) {
	fixture := setup(t)
	fixture.spaces.privateChannelID = uuid.NewString()
	fixture.spaces.privateMembers = map[string]bool{fixture.member: true}
	if _, err := fixture.pool.Exec(context.Background(), `INSERT INTO channels (id, space_id, name, private) VALUES ($1, $2, 'p', true)`,
		fixture.spaces.privateChannelID, fixture.space); err != nil {
		t.Fatal(err)
	}
	bars := waveform(files.WaveformBars)
	cases := []struct {
		name    string
		channel string
		data    []byte
		form    map[string]string
		fields  map[string]any
		// thumbnail: the image is large enough for the job.
		thumbnail bool
	}{
		{name: "notes.txt", data: []byte(strings.Repeat("plain words\n", 100))},
		{name: "small.png", data: pngBytes(t, 8, 6)},
		{name: "portrait.jpg", data: files.JPEGWithOrientation(t, 40, 30, 6)},
		{name: "large.jpg", data: jpegBytes(t, 1600, 1200), thumbnail: true},
		{name: "broken.jpg", data: []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00}},
		{name: "voice.m4a", data: fakeMP4(700),
			form:   map[string]string{"clip": "voice", "duration_ms": "42000", "waveform": bars},
			fields: map[string]any{"clip": "voice", "durationMs": 42000, "waveform": bars}},
		{name: "camera.mp4", data: fakeMP4(700),
			form:   map[string]string{"clip": "camera", "duration_ms": "5000"},
			fields: map[string]any{"clip": "camera", "durationMs": 5000}},
		{name: "private.txt", channel: fixture.spaces.privateChannelID, data: []byte("for the channel's people\n")},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			channel := testCase.channel
			if channel == "" {
				channel = fixture.spaces.channelID
			}
			status, body := fixture.uploadWith(t, "member", channel, testCase.name, testCase.data, testCase.form)
			if status != http.StatusCreated {
				t.Fatalf("multipart: %d %v", status, body)
			}
			want := fixture.attachmentRow(t, body["id"].(string))
			wantJobs := fixture.thumbnailJobs()
			if (len(wantJobs) == 1) != testCase.thumbnail {
				t.Fatalf("multipart queued %d thumbnail jobs", len(wantJobs))
			}

			fields := map[string]any{"channelId": channel, "name": testCase.name, "size": len(testCase.data)}
			for field, value := range testCase.fields {
				fields[field] = value
			}
			status, body = fixture.createUpload("member", fields)
			if status != http.StatusCreated {
				t.Fatalf("create: %d %v", status, body)
			}
			id := body["id"].(string)
			status, answer := fixture.sendInParts(t, id, testCase.data, len(testCase.data)/3+1)
			if status != http.StatusCreated || answer["contentType"] != want.ContentType {
				t.Fatalf("last part: %d %v", status, answer)
			}
			got := fixture.attachmentRow(t, id)
			// The key is the one thing that differs: it carries the id.
			want.StorageKey = "attachment/" + id
			if fmt.Sprintf("%+v", deref(got)) != fmt.Sprintf("%+v", deref(want)) {
				t.Errorf("chunked row differs from multipart:\n got %+v\nwant %+v", deref(got), deref(want))
			}
			if !bytes.Equal(fixture.blobBytes(t, got.StorageKey), testCase.data) {
				t.Error("stored bytes differ from what was sent")
			}
			jobs := fixture.thumbnailJobs()
			if testCase.thumbnail && (len(jobs) != 1 || jobs[0] != id) {
				t.Errorf("thumbnail jobs = %v, want one for %s", jobs, id)
			}
			if !testCase.thumbnail && len(jobs) != 0 {
				t.Errorf("thumbnail jobs = %v, want none", jobs)
			}
		})
	}
}

// deref flattens a row's pointers so two rows print comparably.
func deref(row attachmentRow) map[string]any {
	out := map[string]any{
		"pending": row.Pending, "type": row.ContentType, "size": row.Size, "sha256": fmt.Sprintf("%x", row.Sha256),
		"key": row.StorageKey, "name": row.Name, "owner": row.OwnerID, "waveform": fmt.Sprintf("%x", row.Waveform),
	}
	if row.SpaceID != nil {
		out["space"] = *row.SpaceID
	}
	if row.PrivateChannelID != nil {
		out["private"] = *row.PrivateChannelID
	}
	if row.Width != nil && row.Height != nil {
		out["width"], out["height"] = *row.Width, *row.Height
	}
	if row.Clip != nil {
		out["clip"] = *row.Clip
	}
	if row.DurationMs != nil {
		out["duration"] = *row.DurationMs
	}
	return out
}

// A part at the wrong offset writes nothing and is told the right one.
func TestChunkedUploadRealignsOnConflict(t *testing.T) {
	fixture := setup(t)
	data := patterned(900)
	id := fixture.startUpload(t, "a.bin", len(data))
	if status, body := fixture.putPart("member", id, 300, data[300:600]); status != http.StatusConflict || body["received"] != float64(0) {
		t.Errorf("part ahead of the blob: %d %v", status, body)
	}
	if status, body := fixture.putPart("member", id, 0, data[:600]); status != http.StatusOK {
		t.Fatalf("first part: %d %v", status, body)
	}
	// The same part again, as after a lost answer.
	status, body := fixture.putPart("member", id, 0, data[:600])
	if status != http.StatusConflict || body["received"] != float64(600) || body["error"] == nil {
		t.Errorf("repeated part: %d %v", status, body)
	}
	if status, body := fixture.putPart("member", id, 600, data[600:]); status != http.StatusCreated {
		t.Fatalf("last part: %d %v", status, body)
	}
	if !bytes.Equal(fixture.blobBytes(t, "attachment/"+id), data) {
		t.Error("stored bytes differ from what was sent")
	}
}

// brokenBody yields its bytes and then fails, as a dropped connection.
type brokenBody struct{ data *bytes.Reader }

func (body brokenBody) Read(buffer []byte) (int, error) {
	count, err := body.data.Read(buffer)
	if errors.Is(err, io.EOF) {
		return count, errors.New("connection reset")
	}
	return count, err
}

// A part that breaks mid-body keeps what arrived; the client carries on
// from there, and the hash still covers every byte.
func TestChunkedUploadResumesABrokenPart(t *testing.T) {
	fixture := setup(t)
	data := patterned(4000)
	id := fixture.startUpload(t, "a.bin", len(data))
	if status, body := fixture.putPart("member", id, 0, data[:1000]); status != http.StatusOK {
		t.Fatalf("first part: %d %v", status, body)
	}
	// The second part promises 2000 bytes and delivers 700.
	request := httptest.NewRequest(http.MethodPut, "/files/uploads/"+id+"?offset=1000", brokenBody{bytes.NewReader(data[1000:1700])})
	request.ContentLength = 2000
	request.Header.Set("X-Test-User", "member")
	if status, body := fixture.uploads(request); status != http.StatusBadRequest {
		t.Errorf("broken part: %d %v", status, body)
	}
	status, body := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+id, "member", nil)
	if status != http.StatusOK || body["received"] != float64(1700) {
		t.Fatalf("status after a broken part: %d %v", status, body)
	}
	if status, body := fixture.putPart("member", id, 1700, data[1700:]); status != http.StatusCreated {
		t.Fatalf("resumed part: %d %v", status, body)
	}
	sum := sha256.Sum256(data)
	if row := fixture.attachmentRow(t, id); !bytes.Equal(row.Sha256, sum[:]) {
		t.Error("the hash does not cover the bytes of the broken part")
	}
}

// A restart loses the running hash; the next part reads it back from
// the blob.
func TestChunkedUploadRebuildsTheHashAfterARestart(t *testing.T) {
	fixture := setup(t)
	data := patterned(3000)
	id := fixture.startUpload(t, "a.bin", len(data))
	if status, body := fixture.putPart("member", id, 0, data[:1200]); status != http.StatusOK {
		t.Fatalf("first part: %d %v", status, body)
	}
	fixture.svc = newService(fixture, fixture.avatars) // the process's memory is gone
	if status, body := fixture.putPart("member", id, 1200, data[1200:2000]); status != http.StatusOK {
		t.Fatalf("part after the restart: %d %v", status, body)
	}
	if status, body := fixture.putPart("member", id, 2000, data[2000:]); status != http.StatusCreated {
		t.Fatalf("last part: %d %v", status, body)
	}
	sum := sha256.Sum256(data)
	if row := fixture.attachmentRow(t, id); !bytes.Equal(row.Sha256, sum[:]) {
		t.Error("the hash rebuilt after a restart is wrong")
	}
}

// The client that never saw the last part's answer asks, and is given
// the file; so is one whose server stopped between the last byte and
// the row.
func TestChunkedUploadLostLastAnswer(t *testing.T) {
	fixture := setup(t)
	data := pngBytes(t, 8, 6)
	id := fixture.startUpload(t, "a.png", len(data))
	if status, body := fixture.sendInParts(t, id, data, len(data)); status != http.StatusCreated {
		t.Fatalf("upload: %d %v", status, body)
	}
	status, body := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+id, "member", nil)
	file, _ := body["file"].(map[string]any)
	if status != http.StatusOK || body["received"] != float64(len(data)) || body["size"] != float64(len(data)) ||
		file["id"] != id || file["contentType"] != "image/png" || file["name"] != "a.png" || file["size"] != float64(len(data)) {
		t.Errorf("status of a finished upload: %d %v", status, body)
	}
	// A part for it is told there is nothing left to send.
	if status, body := fixture.putPart("member", id, 0, data); status != http.StatusConflict || body["received"] != float64(len(data)) {
		t.Errorf("part for a finished upload: %d %v", status, body)
	}

	// Every byte on disk, the row still pending, and no memory of it.
	stranded := fixture.startUpload(t, "b.png", len(data))
	if err := fixture.store.WriteAt(context.Background(), "attachment/"+stranded, 0, bytes.NewReader(data), int64(len(data))); err != nil {
		t.Fatal(err)
	}
	status, body = fixture.uploadsAs(http.MethodGet, "/files/uploads/"+stranded, "member", nil)
	file, _ = body["file"].(map[string]any)
	if status != http.StatusOK || file["id"] != stranded || file["contentType"] != "image/png" {
		t.Fatalf("status of a stranded upload: %d %v", status, body)
	}
	sum := sha256.Sum256(data)
	if row := fixture.attachmentRow(t, stranded); row.Pending || !bytes.Equal(row.Sha256, sum[:]) || row.Width == nil || *row.Width != 8 {
		t.Errorf("stranded upload after the status request: %+v", row)
	}
}

func TestChunkedUploadCancel(t *testing.T) {
	fixture := setup(t)
	data := patterned(500)
	id := fixture.startUpload(t, "a.bin", len(data))
	if status, body := fixture.putPart("member", id, 0, data[:200]); status != http.StatusOK {
		t.Fatalf("part: %d %v", status, body)
	}
	if status, body := fixture.uploadsAs(http.MethodDelete, "/files/uploads/"+id, "member", nil); status != http.StatusNoContent {
		t.Fatalf("cancel: %d %v", status, body)
	}
	if fixture.rowExists(t, id) || fixture.blobExists(t, "attachment/"+id) {
		t.Error("a cancelled upload left its row or its blob")
	}
	for _, method := range []string{http.MethodGet, http.MethodDelete} {
		if status, _ := fixture.uploadsAs(method, "/files/uploads/"+id, "member", nil); status != http.StatusNotFound {
			t.Errorf("%s after cancel: %d, want 404", method, status)
		}
	}
	if status, _ := fixture.putPart("member", id, 200, data[200:]); status != http.StatusNotFound {
		t.Errorf("part after cancel: %d, want 404", status)
	}

	// A finished upload is an attachment: cancel leaves it alone.
	finished := fixture.startUpload(t, "b.bin", len(data))
	if status, body := fixture.sendInParts(t, finished, data, len(data)); status != http.StatusCreated {
		t.Fatalf("upload: %d %v", status, body)
	}
	if status, body := fixture.uploadsAs(http.MethodDelete, "/files/uploads/"+finished, "member", nil); status != http.StatusConflict ||
		body["received"] != float64(len(data)) || body["error"] == nil {
		t.Errorf("cancel of a finished upload: %d %v, want 409 with the count", status, body)
	}
	if !fixture.rowExists(t, finished) || !fixture.blobExists(t, "attachment/"+finished) {
		t.Error("cancel removed a finished file")
	}
}

// watchedReader counts the reads made of a body.
type watchedReader struct {
	data  *bytes.Reader
	reads int
}

func (body *watchedReader) Read(buffer []byte) (int, error) {
	body.reads++
	return body.data.Read(buffer)
}

// The id is not a capability: another account's upload is the same 404
// as one that does not exist, on every endpoint, with no body read.
func TestChunkedUploadOfAnotherAccountIsNotFound(t *testing.T) {
	fixture := setup(t)
	data := patterned(500)
	unfinished := fixture.startUpload(t, "a.bin", len(data))
	finished := fixture.startUpload(t, "b.bin", len(data))
	if status, body := fixture.sendInParts(t, finished, data, len(data)); status != http.StatusCreated {
		t.Fatalf("upload: %d %v", status, body)
	}
	// owner is in the same space and may download the finished file.
	for name, id := range map[string]string{"unfinished": unfinished, "finished": finished, "unknown": uuid.NewString(), "malformed": "nope"} {
		body := &watchedReader{data: bytes.NewReader(data)}
		request := httptest.NewRequest(http.MethodPut, "/files/uploads/"+id+"?offset=0", body)
		request.ContentLength = int64(len(data))
		request.Header.Set("X-Test-User", "owner")
		if status, _ := fixture.uploads(request); status != http.StatusNotFound {
			t.Errorf("%s: PUT as another account: %d, want 404", name, status)
		}
		if body.reads != 0 {
			t.Errorf("%s: the body was read %d times before the refusal", name, body.reads)
		}
		for _, method := range []string{http.MethodGet, http.MethodDelete} {
			if status, _ := fixture.uploadsAs(method, "/files/uploads/"+id, "owner", nil); status != http.StatusNotFound {
				t.Errorf("%s: %s as another account: %d, want 404", name, method, status)
			}
		}
	}
	if status, _ := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+unfinished, "", nil); status != http.StatusUnauthorized {
		t.Errorf("signed out: %d, want 401", status)
	}
	if !fixture.rowExists(t, unfinished) || fixture.blobExists(t, "attachment/"+unfinished) {
		t.Error("another account's requests changed the upload")
	}
}

func TestChunkedUploadCreateRejects(t *testing.T) {
	fixture := setup(t)
	fixture.svc.UsePolicy(fakePolicy{maxUpload: 4 << 20})
	channel := fixture.spaces.channelID
	cases := []struct {
		name   string
		user   string
		fields map[string]any
		want   int
		says   string
	}{
		{"signed out", "", map[string]any{"channelId": channel, "size": 10}, http.StatusUnauthorized, ""},
		{"non-member", "other", map[string]any{"channelId": channel, "size": 10}, http.StatusForbidden, ""},
		{"unknown channel", "member", map[string]any{"channelId": uuid.NewString(), "size": 10}, http.StatusNotFound, ""},
		{"missing channel", "member", map[string]any{"size": 10}, http.StatusBadRequest, ""},
		{"no size", "member", map[string]any{"channelId": channel}, http.StatusBadRequest, "empty"},
		{"negative size", "member", map[string]any{"channelId": channel, "size": -1}, http.StatusBadRequest, "empty"},
		{"over the cap", "member", map[string]any{"channelId": channel, "size": (4 << 20) + 1}, http.StatusRequestEntityTooLarge, "4 MB"},
		{"unknown clip", "member", map[string]any{"channelId": channel, "size": 10, "clip": "podcast"}, http.StatusBadRequest, "clip must be"},
		{"clip too long", "member", map[string]any{"channelId": channel, "size": 10, "clip": "voice", "durationMs": 3_600_001}, http.StatusBadRequest, "duration_ms"},
		{"clip of no length", "member", map[string]any{"channelId": channel, "size": 10, "clip": "voice", "durationMs": 0}, http.StatusBadRequest, "duration_ms"},
		{"waveform on a camera clip", "member", map[string]any{"channelId": channel, "size": 10, "clip": "camera", "waveform": waveform(files.WaveformBars)}, http.StatusBadRequest, "waveform"},
		{"short waveform", "member", map[string]any{"channelId": channel, "size": 10, "clip": "voice", "waveform": waveform(8)}, http.StatusBadRequest, "waveform"},
	}
	for _, testCase := range cases {
		status, body := fixture.createUpload(testCase.user, testCase.fields)
		message, _ := body["error"].(string)
		if status != testCase.want || message == "" || !strings.Contains(message, testCase.says) {
			t.Errorf("%s: %d %v, want %d", testCase.name, status, body, testCase.want)
		}
	}
	if status, body := fixture.uploadsAs(http.MethodPost, "/files/uploads", "member", strings.NewReader("not json")); status != http.StatusBadRequest {
		t.Errorf("not JSON: %d %v", status, body)
	}
	long := `{"channelId":"` + channel + `","size":10,"name":"` + strings.Repeat("a", 32<<10) + `"}`
	if status, body := fixture.uploadsAs(http.MethodPost, "/files/uploads", "member", strings.NewReader(long)); status != http.StatusBadRequest {
		t.Errorf("an oversized body: %d %v", status, body)
	}
	var rows int
	if err := fixture.pool.QueryRow(context.Background(), `SELECT count(*) FROM files`).Scan(&rows); err != nil || rows != 0 {
		t.Errorf("refused creates left %d rows (%v)", rows, err)
	}
}

// The declared size is held against the quota from the first request.
func TestChunkedUploadReservesTheQuota(t *testing.T) {
	fixture := setup(t)
	fixture.svc.UsePolicy(fakePolicy{quota: 1000})
	channel := fixture.spaces.channelID
	status, body := fixture.createUpload("member", map[string]any{"channelId": channel, "size": 1001})
	if message, _ := body["error"].(string); status != http.StatusInsufficientStorage || !strings.Contains(message, "upload storage is full") {
		t.Errorf("over the quota: %d %v", status, body)
	}
	first := fixture.startUpload(t, "a.bin", 600)
	if status, body := fixture.createUpload("member", map[string]any{"channelId": channel, "size": 600}); status != http.StatusInsufficientStorage {
		t.Errorf("a second upload past what the first reserved: %d %v", status, body)
	}
	// A multipart upload meets the reservation too.
	if status, body := fixture.upload(t, "member", channel, "b.bin", make([]byte, 600)); status != http.StatusInsufficientStorage {
		t.Errorf("multipart past the reservation: %d %v", status, body)
	}
	if status, _ := fixture.uploadsAs(http.MethodDelete, "/files/uploads/"+first, "member", nil); status != http.StatusNoContent {
		t.Fatalf("cancel: %d", status)
	}
	fixture.startUpload(t, "c.bin", 600)
}

func TestChunkedUploadLimitsUnfinishedUploads(t *testing.T) {
	fixture := setup(t)
	channel := fixture.spaces.channelID
	var ids []string
	for range files.MaxUnfinishedUploads {
		ids = append(ids, fixture.startUpload(t, "a.bin", 10))
	}
	status, body := fixture.createUpload("member", map[string]any{"channelId": channel, "size": 10})
	if status != http.StatusTooManyRequests || body["error"] == nil {
		t.Errorf("the eleventh: %d %v", status, body)
	}
	// Another account has its own ten.
	if status, body := fixture.createUpload("owner", map[string]any{"channelId": channel, "size": 10}); status != http.StatusCreated {
		t.Errorf("another account: %d %v", status, body)
	}
	// Finishing one makes room, and so does cancelling one.
	if status, body := fixture.putPart("member", ids[0], 0, patterned(10)); status != http.StatusCreated {
		t.Fatalf("finish: %d %v", status, body)
	}
	fixture.startUpload(t, "b.bin", 10)
	if status, _ := fixture.uploadsAs(http.MethodDelete, "/files/uploads/"+ids[1], "member", nil); status != http.StatusNoContent {
		t.Fatalf("cancel: %d", status)
	}
	fixture.startUpload(t, "c.bin", 10)
}

// A part is refused by its length alone, before a byte of it is read.
func TestChunkedUploadPartLengthChecks(t *testing.T) {
	fixture := setup(t)
	id := fixture.startUpload(t, "a.bin", files.UploadPartBytes+1000)
	small := fixture.startUpload(t, "b.bin", 500)
	cases := []struct {
		name   string
		id     string
		query  string
		length int64
		want   int
	}{
		{"over the part size", id, "?offset=0", files.UploadPartBytes + 1, http.StatusRequestEntityTooLarge},
		{"more than declared", small, "?offset=0", 501, http.StatusBadRequest},
		{"no length", small, "?offset=0", -1, http.StatusBadRequest},
		{"empty", small, "?offset=0", 0, http.StatusBadRequest},
		{"no offset", small, "", 100, http.StatusBadRequest},
		{"negative offset", small, "?offset=-1", 100, http.StatusBadRequest},
		{"offset past the end", small, "?offset=500", 1, http.StatusBadRequest},
	}
	for _, testCase := range cases {
		body := &watchedReader{data: bytes.NewReader(make([]byte, 600))}
		request := httptest.NewRequest(http.MethodPut, "/files/uploads/"+testCase.id+testCase.query, body)
		request.ContentLength = testCase.length
		request.Header.Set("X-Test-User", "member")
		status, answer := fixture.uploads(request)
		if status != testCase.want || answer["error"] == nil {
			t.Errorf("%s: %d %v, want %d", testCase.name, status, answer, testCase.want)
		}
		if body.reads != 0 {
			t.Errorf("%s: the body was read %d times before the refusal", testCase.name, body.reads)
		}
	}
	if fixture.blobExists(t, "attachment/"+id) || fixture.blobExists(t, "attachment/"+small) {
		t.Error("a refused part reached the blob")
	}

	// A body longer than its Content-Length is cut at it.
	data := patterned(500)
	request := httptest.NewRequest(http.MethodPut, "/files/uploads/"+small+"?offset=0", bytes.NewReader(append(data[:200:200], make([]byte, 400)...)))
	request.ContentLength = 200
	request.Header.Set("X-Test-User", "member")
	if status, answer := fixture.uploads(request); status != http.StatusRequestEntityTooLarge && status != http.StatusOK {
		t.Errorf("a body past its length: %d %v", status, answer)
	}
	status, answer := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+small, "member", nil)
	if received, _ := answer["received"].(float64); status != http.StatusOK || received > 200 {
		t.Errorf("a body past its length stored %v bytes", answer["received"])
	}
}

// heldPart is a part whose body the test feeds by hand, so the request
// stays in flight.
type heldPart struct {
	body *io.PipeWriter
	done chan int
}

func (f *fixture) holdPart(t *testing.T, id string, offset, length int) heldPart {
	t.Helper()
	reader, writer := io.Pipe()
	request := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/files/uploads/%s?offset=%d", id, offset), reader)
	request.ContentLength = int64(length)
	request.Header.Set("X-Test-User", "member")
	held := heldPart{body: writer, done: make(chan int, 1)}
	go func() {
		status, _ := f.uploads(request)
		held.done <- status
	}()
	return held
}

// Two requests for one upload: the lock admits one, the other is told
// the count. A cancel waits for the part to end.
func TestChunkedUploadOneRequestAtATime(t *testing.T) {
	fixture := setup(t)
	data := patterned(1000)
	id := fixture.startUpload(t, "a.bin", len(data))
	held := fixture.holdPart(t, id, 0, 600)
	// Once these bytes are read the first request holds the lock.
	if _, err := held.body.Write(data[:300]); err != nil {
		t.Fatal(err)
	}
	status, body := fixture.putPart("member", id, 0, data[:600])
	if status != http.StatusConflict || body["error"] == nil {
		t.Fatalf("a second request at once: %d %v", status, body)
	}
	if received, _ := body["received"].(float64); received > 300 {
		t.Errorf("the second request was told %v bytes", body["received"])
	}
	if _, err := held.body.Write(data[300:600]); err != nil {
		t.Fatal(err)
	}
	_ = held.body.Close()
	if status := <-held.done; status != http.StatusOK {
		t.Fatalf("the first request: %d", status)
	}

	// A cancel sent while a part is still arriving waits for it to end.
	held = fixture.holdPart(t, id, 600, 400)
	if _, err := held.body.Write(data[600:700]); err != nil {
		t.Fatal(err)
	}
	cancelled := make(chan int, 1)
	go func() {
		status, _ := fixture.uploadsAs(http.MethodDelete, "/files/uploads/"+id, "member", nil)
		cancelled <- status
	}()
	select {
	case status := <-cancelled:
		t.Fatalf("the cancel did not wait for the part: %d", status)
	case <-time.After(100 * time.Millisecond):
	}
	_ = held.body.CloseWithError(errors.New("aborted"))
	if status := <-held.done; status != http.StatusBadRequest {
		t.Errorf("the aborted part: %d", status)
	}
	if status := <-cancelled; status != http.StatusNoContent {
		t.Errorf("the cancel: %d", status)
	}
	if fixture.rowExists(t, id) || fixture.blobExists(t, "attachment/"+id) {
		t.Error("a cancelled upload left its row or its blob")
	}
}

// A part holds one of the account's upload slots while its body arrives.
func TestChunkedUploadPartsTakeUploadSlots(t *testing.T) {
	fixture := setup(t)
	var parts []heldPart
	for range files.MaxInflightUploads {
		id := fixture.startUpload(t, "a.bin", 100)
		held := fixture.holdPart(t, id, 0, 100)
		if _, err := held.body.Write([]byte{1}); err != nil {
			t.Fatal(err)
		}
		parts = append(parts, held)
	}
	extra := fixture.startUpload(t, "b.bin", 100)
	if status, body := fixture.putPart("member", extra, 0, patterned(100)); status != http.StatusTooManyRequests {
		t.Errorf("a part past the slots: %d %v", status, body)
	}
	for _, held := range parts {
		_ = held.body.CloseWithError(errors.New("aborted"))
		<-held.done
	}
	if status, body := fixture.putPart("member", extra, 0, patterned(100)); status != http.StatusCreated {
		t.Errorf("a part once the slots are back: %d %v", status, body)
	}
}

// ageUpload moves an upload's row, and its blob when it has one, into the past.
func (f *fixture) ageUpload(t *testing.T, id string, row, blobAge time.Duration) {
	t.Helper()
	if _, err := f.pool.Exec(context.Background(), `UPDATE files SET created_at = now() - $2::interval WHERE id = $1`, id, row.String()); err != nil {
		t.Fatal(err)
	}
	if !f.blobExists(t, "attachment/"+id) {
		return
	}
	then := time.Now().Add(-blobAge)
	if err := os.Chtimes(filepath.Join(f.store.Root(), "attachment", id), then, then); err != nil {
		t.Fatal(err)
	}
}

// The reap job removes an upload that has received nothing for an hour
// and nothing else.
func TestReapUploads(t *testing.T) {
	fixture := setup(t)
	data := patterned(1000)
	start := func(name string, sent int) string {
		id := fixture.startUpload(t, name, len(data))
		if sent > 0 {
			if status, body := fixture.putPart("member", id, 0, data[:sent]); status != http.StatusOK {
				t.Fatalf("%s: part: %d %v", name, status, body)
			}
		}
		return id
	}
	stalled := start("stalled.bin", 400)
	fixture.ageUpload(t, stalled, 3*time.Hour, 2*time.Hour)
	neverSent := start("never-sent.bin", 0)
	fixture.ageUpload(t, neverSent, 2*time.Hour, 0)
	fresh := start("fresh.bin", 400)
	// Started long ago, still receiving: the blob's time is what counts.
	slow := start("slow.bin", 400)
	fixture.ageUpload(t, slow, 5*time.Hour, 10*time.Minute)
	notYet := start("not-yet.bin", 0)
	fixture.ageUpload(t, notYet, 50*time.Minute, 0)
	// A finished attachment nobody sent, and a pending avatar, both old.
	finished := fixture.startUpload(t, "finished.bin", len(data))
	if status, body := fixture.sendInParts(t, finished, data, len(data)); status != http.StatusCreated {
		t.Fatalf("upload: %d %v", status, body)
	}
	fixture.ageUpload(t, finished, 3*time.Hour, 3*time.Hour)
	avatar, avatarKey := fixture.fileRow(t, "avatar", 3*time.Hour)
	if _, err := fixture.pool.Exec(context.Background(), `UPDATE files SET pending = true WHERE id = $1`, avatar); err != nil {
		t.Fatal(err)
	}

	report, err := fixture.svc.ReapUploads(context.Background(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if report.Uploads != 2 || report.Bytes != 400 {
		t.Errorf("report: %+v, want 2 uploads and the 400 bytes one had received", report)
	}
	for name, testCase := range map[string]struct {
		id, key string
		row     bool
		blob    bool
	}{
		"stalled goes":              {stalled, "attachment/" + stalled, false, false},
		"never sent goes":           {neverSent, "attachment/" + neverSent, false, false},
		"fresh stays":               {fresh, "attachment/" + fresh, true, true},
		"old but receiving stays":   {slow, "attachment/" + slow, true, true},
		"under an hour stays":       {notYet, "attachment/" + notYet, true, false},
		"finished attachment stays": {finished, "attachment/" + finished, true, true},
		"pending avatar stays":      {avatar, avatarKey, true, true},
	} {
		if fixture.rowExists(t, testCase.id) != testCase.row || fixture.blobExists(t, testCase.key) != testCase.blob {
			t.Errorf("%s: row %v blob %v", name, fixture.rowExists(t, testCase.id), fixture.blobExists(t, testCase.key))
		}
	}
	// What is left carries on.
	if status, body := fixture.putPart("member", fresh, 400, data[400:]); status != http.StatusCreated {
		t.Errorf("the fresh upload after the pass: %d %v", status, body)
	}
	if status, _ := fixture.putPart("member", stalled, 400, data[400:]); status != http.StatusNotFound {
		t.Errorf("a part for a reaped upload: %d, want 404", status)
	}
}

// An upload a request is writing is left for the next pass.
func TestReapUploadsSkipsOneInFlight(t *testing.T) {
	fixture := setup(t)
	id := fixture.startUpload(t, "a.bin", 1000)
	fixture.ageUpload(t, id, 3*time.Hour, 0)
	// The request holds the lock before its first byte reaches the blob.
	held := fixture.holdPart(t, id, 0, 1000)
	for fixture.svc.UploadIsFree(id) {
		time.Sleep(time.Millisecond)
	}
	report, err := fixture.svc.ReapUploads(context.Background(), time.Now())
	if err != nil || report.Uploads != 0 || !fixture.rowExists(t, id) {
		t.Errorf("reaped an upload in flight: %+v %v", report, err)
	}
	_ = held.body.CloseWithError(errors.New("aborted"))
	<-held.done
}

// A part that stops arriving is ended with 408 and keeps what it sent.
func TestChunkedUploadStalledPartIsEnded(t *testing.T) {
	fixture := setup(t)
	fixture.svc.UseUploadIdle(100 * time.Millisecond)
	id := fixture.startUpload(t, "a.bin", 1000)
	mux := http.NewServeMux()
	mux.Handle("PUT /files/uploads/{id}", fixture.svc.UploadPartHandler())
	server := httptest.NewServer(mux)
	defer server.Close()

	conn, err := net.Dial("tcp", server.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()
	// Headers that promise 1000 bytes, the first 300, and then nothing.
	head := "PUT /files/uploads/" + id + "?offset=0 HTTP/1.1\r\nHost: stoop\r\nX-Test-User: member\r\nContent-Length: 1000\r\n\r\n"
	if _, err := conn.Write(append([]byte(head), patterned(300)...)); err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	res, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatalf("a stalled part was never answered: %v", err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusRequestTimeout {
		t.Errorf("status = %d, want 408", res.StatusCode)
	}
	status, body := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+id, "member", nil)
	if status != http.StatusOK || body["received"] != float64(300) {
		t.Errorf("after a stalled part: %d %v", status, body)
	}
	if status, body := fixture.putPart("member", id, 300, patterned(1000)[300:]); status != http.StatusCreated {
		t.Errorf("the rest: %d %v", status, body)
	}
}

// faultyStore is the store with failures a test switches on.
type faultyStore struct {
	blob.Store
	// failWrite: the next WriteAt keeps 100 bytes, reads 50 more and fails.
	failWrite bool
	// failOpen: the next OpenRange fails.
	failOpen bool
	// onStat runs once, before the next Stat.
	onStat func()
}

func (store *faultyStore) WriteAt(ctx context.Context, key string, offset int64, source io.Reader, size int64) error {
	if !store.failWrite {
		return store.Store.WriteAt(ctx, key, offset, source, size)
	}
	store.failWrite = false
	if err := store.Store.WriteAt(ctx, key, offset, io.LimitReader(source, 100), 100); err != nil {
		return err
	}
	_, _ = io.CopyN(io.Discard, source, 50)
	return errors.New("blob: write: no space left on device")
}

func (store *faultyStore) OpenRange(ctx context.Context, key string, offset, length int64) (io.ReadCloser, blob.Stat, error) {
	if store.failOpen {
		store.failOpen = false
		return nil, blob.Stat{}, errors.New("blob: input/output error")
	}
	return store.Store.OpenRange(ctx, key, offset, length)
}

func (store *faultyStore) Stat(ctx context.Context, key string) (blob.Stat, error) {
	if hook := store.onStat; hook != nil {
		store.onStat = nil
		hook()
	}
	return store.Store.Stat(ctx, key)
}

// withFaultyStore rebuilds the fixture's service on a store that can fail.
func (f *fixture) withFaultyStore() *faultyStore {
	store := &faultyStore{Store: f.store}
	f.svc = files.New(f.pool, store, f.bus, f.avatars, f.spaces, f.sess, slog.New(slog.NewTextHandler(io.Discard, nil)))
	f.svc.UseJobs(f.queue)
	return store
}

// A write that fails after the hash has read past what reached the disk:
// the hash is read back from the blob before the next part.
func TestChunkedUploadRebuildsTheHashAfterAFailedWrite(t *testing.T) {
	fixture := setup(t)
	store := fixture.withFaultyStore()
	data := patterned(2000)
	id := fixture.startUpload(t, "a.bin", len(data))
	if status, body := fixture.putPart("member", id, 0, data[:500]); status != http.StatusOK {
		t.Fatalf("first part: %d %v", status, body)
	}
	store.failWrite = true
	if status, body := fixture.putPart("member", id, 500, data[500:1500]); status != http.StatusInternalServerError {
		t.Errorf("a part the store failed: %d %v", status, body)
	}
	status, body := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+id, "member", nil)
	if status != http.StatusOK || body["received"] != float64(600) {
		t.Fatalf("status after a failed write: %d %v", status, body)
	}
	if status, body := fixture.putPart("member", id, 600, data[600:]); status != http.StatusCreated {
		t.Fatalf("the rest: %d %v", status, body)
	}
	sum := sha256.Sum256(data)
	if row := fixture.attachmentRow(t, id); !bytes.Equal(row.Sha256, sum[:]) {
		t.Error("the hash kept bytes that never reached the blob")
	}
}

// Finishing that fails after the last byte landed leaves the upload
// pending and whole; the status request finishes it.
func TestChunkedUploadStatusFinishesAFailedFinish(t *testing.T) {
	fixture := setup(t)
	store := fixture.withFaultyStore()
	data := pngBytes(t, 8, 6)
	id := fixture.startUpload(t, "a.png", len(data))
	store.failOpen = true
	if status, body := fixture.putPart("member", id, 0, data); status != http.StatusInternalServerError {
		t.Fatalf("a part whose finish failed: %d %v", status, body)
	}
	if row := fixture.attachmentRow(t, id); !row.Pending {
		t.Fatal("a failed finish readied the row")
	}
	status, body := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+id, "member", nil)
	file, _ := body["file"].(map[string]any)
	if status != http.StatusOK || file["id"] != id || file["contentType"] != "image/png" {
		t.Fatalf("status after a failed finish: %d %v", status, body)
	}
	sum := sha256.Sum256(data)
	if row := fixture.attachmentRow(t, id); row.Pending || !bytes.Equal(row.Sha256, sum[:]) || row.Width == nil || *row.Width != 8 {
		t.Errorf("row after the status request: %+v", row)
	}
}

// A whole upload whose row goes between the status request's lookup and
// its lock is not found, and one finished in that moment is the file.
func TestChunkedUploadStatusOfAnUploadThatJustChanged(t *testing.T) {
	fixture := setup(t)
	store := fixture.withFaultyStore()
	data := patterned(300)
	whole := func() string {
		id := fixture.startUpload(t, "a.bin", len(data))
		if err := fixture.store.WriteAt(context.Background(), "attachment/"+id, 0, bytes.NewReader(data), int64(len(data))); err != nil {
			t.Fatal(err)
		}
		return id
	}
	gone := whole()
	store.onStat = func() {
		if _, err := fixture.pool.Exec(context.Background(), `DELETE FROM files WHERE id = $1`, gone); err != nil {
			t.Error(err)
		}
	}
	if status, body := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+gone, "member", nil); status != http.StatusNotFound {
		t.Errorf("status of an upload removed a moment ago: %d %v", status, body)
	}

	finished := whole()
	store.onStat = func() {
		if _, err := fixture.pool.Exec(context.Background(),
			`UPDATE files SET pending = false, content_type = 'text/plain', sha256 = '\x01' WHERE id = $1`, finished); err != nil {
			t.Error(err)
		}
	}
	status, body := fixture.uploadsAs(http.MethodGet, "/files/uploads/"+finished, "member", nil)
	file, _ := body["file"].(map[string]any)
	if status != http.StatusOK || file["id"] != finished || file["contentType"] != "text/plain" {
		t.Errorf("status of an upload finished a moment ago: %d %v", status, body)
	}
	if row := fixture.attachmentRow(t, finished); !bytes.Equal(row.Sha256, []byte{1}) {
		t.Error("a finished upload was finished again")
	}
}

// The request that starts an upload is ended when its body stops
// arriving, as a part is.
func TestChunkedUploadStalledCreateIsEnded(t *testing.T) {
	fixture := setup(t)
	fixture.svc.UseUploadIdle(100 * time.Millisecond)
	mux := http.NewServeMux()
	mux.Handle("POST /files/uploads", fixture.svc.CreateUploadHandler())
	server := httptest.NewServer(mux)
	defer server.Close()

	conn, err := net.Dial("tcp", server.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()
	head := "POST /files/uploads HTTP/1.1\r\nHost: stoop\r\nX-Test-User: member\r\nContent-Length: 200\r\n\r\n{\"channelId\":"
	if _, err := io.WriteString(conn, head); err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	res, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatalf("a stalled create was never answered: %v", err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusRequestTimeout {
		t.Errorf("status = %d, want 408", res.StatusCode)
	}
}

// The cap a chunked upload is measured against at create: the default
// when the operator set none, and otherwise their number, below or above
// the default, with nothing of the module's on top.
func TestUploadCap(t *testing.T) {
	fixture := setup(t)
	channel := fixture.spaces.channelID
	const megabyte = 1 << 20
	cases := []struct {
		name     string
		operator int64
		size     int64
		want     int
		says     string
	}{
		{"unset, at the default", 0, files.DefaultMaxAttachmentBytes, http.StatusCreated, ""},
		{"unset, over the default", 0, files.DefaultMaxAttachmentBytes + 1, http.StatusRequestEntityTooLarge, "file must be 500 MB or smaller"},
		{"200 MB set, 150 MB", 200 * megabyte, 150 * megabyte, http.StatusCreated, ""},
		{"200 MB set, 250 MB", 200 * megabyte, 250 * megabyte, http.StatusRequestEntityTooLarge, "file must be 200 MB or smaller"},
		{"8 MB set, 9 MB", 8 * megabyte, 9 * megabyte, http.StatusRequestEntityTooLarge, "file must be 8 MB or smaller"},
		{"2 GB set, at it", 2048 * megabyte, 2048 * megabyte, http.StatusCreated, ""},
		{"2 GB set, over it", 2048 * megabyte, 2048*megabyte + 1, http.StatusRequestEntityTooLarge, "file must be 2 GB or smaller"},
		{"1.5 GB set, over it", 1536 * megabyte, 1536*megabyte + 1, http.StatusRequestEntityTooLarge, "file must be 1536 MB or smaller"},
		{"1.5 MB set, over it", megabyte + megabyte/2, 2 * megabyte, http.StatusRequestEntityTooLarge, "file must be 1.5 MB or smaller"},
		{"half a megabyte set, over it", megabyte / 2, megabyte, http.StatusRequestEntityTooLarge, "file must be 512 KB or smaller"},
		{"5000 bytes set, over it", 5000, 5001, http.StatusRequestEntityTooLarge, "file must be 4.9 KB or smaller"},
	}
	for _, testCase := range cases {
		fixture.svc.UsePolicy(fakePolicy{maxUpload: testCase.operator})
		status, body := fixture.createUpload("member", map[string]any{"channelId": channel, "name": "big.bin", "size": testCase.size})
		message, _ := body["error"].(string)
		if status != testCase.want || message != testCase.says {
			t.Errorf("%s: %d %v, want %d %q", testCase.name, status, body, testCase.want, testCase.says)
		}
	}
}

// Each part, status and cancel asks what starting the upload asked, of
// whatever credential the caller holds. With the identity built directly:
// a bot token for the upload's space that may post goes on; one for
// another space, one that may not post, and the same one once its holder
// is no longer in the space are refused on all three routes.
func TestChunkedUploadAsksAgainAtEveryPart(t *testing.T) {
	fixture := setup(t)
	token := func(spaceID string, grants ...authctx.Action) authctx.Identity {
		return authctx.Identity{UserID: fixture.member, Role: authctx.RoleMember, Kind: authctx.KindBot, Credential: authctx.Credential{
			ID: uuid.NewString(), Kind: authctx.CredentialBotToken, Grants: grants, Bounded: true, Spaces: []string{spaceID},
		}}
	}
	fixture.sess.users["posts"] = token(fixture.space, authctx.MessagesRead, authctx.MessagesPost)
	fixture.sess.users["reads"] = token(fixture.space, authctx.MessagesRead)
	fixture.sess.users["elsewhere"] = token(uuid.NewString(), authctx.MessagesRead, authctx.MessagesPost)
	data := patterned(100)
	status, body := fixture.createUpload("posts", map[string]any{"channelId": fixture.spaces.channelID, "name": "a.bin", "size": len(data)})
	if status != http.StatusCreated {
		t.Fatalf("create upload: %d %v", status, body)
	}
	id := body["id"].(string)
	if status, body := fixture.putPart("posts", id, 0, data[:40]); status != http.StatusOK {
		t.Fatalf("first part: %d %v", status, body)
	}
	refused := func(user, why string) {
		t.Helper()
		if status, _ := fixture.putPart(user, id, 40, data[40:]); status != http.StatusForbidden {
			t.Errorf("%s: PUT answered %d", why, status)
		}
		for _, method := range []string{http.MethodGet, http.MethodDelete} {
			if status, _ := fixture.uploadsAs(method, "/files/uploads/"+id, user, nil); status != http.StatusForbidden {
				t.Errorf("%s: %s answered %d", why, method, status)
			}
		}
	}
	refused("elsewhere", "another space's token")
	refused("reads", "a token that may not post")
	delete(fixture.spaces.members, fixture.member)
	refused("posts", "a holder no longer in the space")
	if !fixture.rowExists(t, id) {
		t.Error("a refused request removed the upload")
	}
}
