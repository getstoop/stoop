package files_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"net/http"
	"strings"
	"testing"

	"github.com/getstoop/stoop/internal/files"
)

// waveform is a voice clip's form value: bars bytes, base64.
func waveform(bars int) string {
	return base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{7}, bars))
}

// A clip's fields are stored as sent and reach the port.
func TestUploadClipFieldsAreStored(t *testing.T) {
	fixture := setup(t)
	channelID := fixture.spaces.channelID
	bars := bytes.Repeat([]byte{7}, files.WaveformBars)
	cases := []struct {
		name   string
		fields map[string]string
		want   files.Info
	}{
		{"voice with everything", map[string]string{"clip": "voice", "duration_ms": "42000", "waveform": waveform(64)},
			files.Info{Clip: files.ClipVoice, DurationMs: 42000, Waveform: bars}},
		{"voice with no waveform", map[string]string{"clip": "voice", "duration_ms": "1"},
			files.Info{Clip: files.ClipVoice, DurationMs: 1}},
		{"camera at the longest", map[string]string{"clip": "camera", "duration_ms": "3600000"},
			files.Info{Clip: files.ClipCamera, DurationMs: 3600000}},
		{"screen with no duration", map[string]string{"clip": "screen"},
			files.Info{Clip: files.ClipScreen}},
		{"not a clip", nil, files.Info{}},
		{"duration and waveform without clip are ignored, well formed", map[string]string{"duration_ms": "42000", "waveform": waveform(64)},
			files.Info{}},
		{"duration and waveform without clip are ignored, malformed", map[string]string{"duration_ms": "soon", "waveform": "!!"},
			files.Info{}},
	}
	for _, testCase := range cases {
		status, body := fixture.uploadWith(t, "member", channelID, "clip.bin", []byte("not really media"), testCase.fields)
		if status != http.StatusCreated {
			t.Errorf("%s: status %d: %v", testCase.name, status, body)
			continue
		}
		id, _ := body["id"].(string)
		infos, err := fixture.svc.GetFiles(context.Background(), []string{id})
		if err != nil || len(infos) != 1 {
			t.Fatalf("%s: GetFiles: %v %+v", testCase.name, err, infos)
		}
		got := infos[0]
		if got.Clip != testCase.want.Clip || got.DurationMs != testCase.want.DurationMs || !bytes.Equal(got.Waveform, testCase.want.Waveform) {
			t.Errorf("%s: clip %q, %d ms, waveform %v; want %q, %d ms, %v", testCase.name,
				got.Clip, got.DurationMs, got.Waveform, testCase.want.Clip, testCase.want.DurationMs, testCase.want.Waveform)
		}
	}

	// What was not sent is NULL, not a zero.
	var clips, durations, waveforms int
	err := fixture.pool.QueryRow(context.Background(),
		`SELECT count(clip), count(duration_ms), count(waveform) FROM files`).Scan(&clips, &durations, &waveforms)
	if err != nil {
		t.Fatal(err)
	}
	if clips != 4 || durations != 3 || waveforms != 1 {
		t.Errorf("rows with clip, duration, waveform = %d, %d, %d; want 4, 3, 1", clips, durations, waveforms)
	}
}

// A clip field the server can't use is a 400 in the handler's usual
// shape, and nothing is stored.
func TestUploadClipFieldsAreRefused(t *testing.T) {
	fixture := setup(t)
	channelID := fixture.spaces.channelID
	cases := []struct {
		name   string
		fields map[string]string
		says   string
	}{
		{"unknown kind", map[string]string{"clip": "gif"}, "clip must be"},
		{"kind in capitals", map[string]string{"clip": "Voice"}, "clip must be"},
		{"duration not a number", map[string]string{"clip": "voice", "duration_ms": "soon"}, "duration_ms must be"},
		{"duration with a fraction", map[string]string{"clip": "voice", "duration_ms": "1.5"}, "duration_ms must be"},
		{"duration zero", map[string]string{"clip": "camera", "duration_ms": "0"}, "duration_ms must be"},
		{"duration negative", map[string]string{"clip": "camera", "duration_ms": "-1"}, "duration_ms must be"},
		{"duration over an hour", map[string]string{"clip": "screen", "duration_ms": "3600001"}, "duration_ms must be"},
		{"duration past an int", map[string]string{"clip": "screen", "duration_ms": "99999999999999999999"}, "duration_ms must be"},
		{"waveform not base64", map[string]string{"clip": "voice", "waveform": "!!"}, "waveform must be"},
		{"waveform url-safe base64", map[string]string{"clip": "voice", "waveform": base64.URLEncoding.EncodeToString(bytes.Repeat([]byte{0xff}, 64))}, "waveform must be"},
		{"waveform too short", map[string]string{"clip": "voice", "waveform": waveform(63)}, "waveform must be"},
		{"waveform too long", map[string]string{"clip": "voice", "waveform": waveform(65)}, "waveform must be"},
		{"waveform on a camera clip", map[string]string{"clip": "camera", "waveform": waveform(64)}, "waveform is only for a voice clip"},
		{"waveform on a screen recording", map[string]string{"clip": "screen", "waveform": waveform(64)}, "waveform is only for a voice clip"},
	}
	for _, testCase := range cases {
		status, body := fixture.uploadWith(t, "member", channelID, "clip.bin", []byte("not really media"), testCase.fields)
		message, _ := body["error"].(string)
		if status != http.StatusBadRequest || !strings.Contains(message, testCase.says) {
			t.Errorf("%s: status %d, error %q; want 400 saying %q", testCase.name, status, message, testCase.says)
		}
	}
	var stored int
	if err := fixture.pool.QueryRow(context.Background(), `SELECT count(*) FROM files`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != 0 {
		t.Errorf("refused uploads stored %d files", stored)
	}
}

// A voice clip in an MP4 container is stored and served as audio/mp4,
// and that is the only type the clip field changes.
func TestUploadVoiceClipNarrowsMP4ToAudio(t *testing.T) {
	fixture := setup(t)
	channelID := fixture.spaces.channelID
	mov := append([]byte("\x00\x00\x00\x14ftypqt  \x00\x00\x00\x00qt  "), bytes.Repeat([]byte{1}, 100)...)
	webm := append([]byte("\x1a\x45\xdf\xa3"), bytes.Repeat([]byte{1}, 100)...)
	cases := []struct {
		name string
		clip string
		body []byte
		want string
	}{
		{"voice clip, mp4", "voice", fakeMP4(256), "audio/mp4"},
		{"camera clip, mp4", "camera", fakeMP4(256), "video/mp4"},
		{"screen recording, mp4", "screen", fakeMP4(256), "video/mp4"},
		{"not a clip, mp4", "", fakeMP4(256), "video/mp4"},
		{"voice clip that is an image", "voice", pngBytes(t, 8, 8), "image/png"},
		{"voice clip that is a mov", "voice", mov, "video/quicktime"},
		{"voice clip, webm", "voice", webm, "video/webm"},
		{"voice clip that is text", "voice", []byte("just some words\n"), "text/plain; charset=utf-8"},
	}
	for _, testCase := range cases {
		var fields map[string]string
		if testCase.clip != "" {
			fields = map[string]string{"clip": testCase.clip, "duration_ms": "5000"}
		}
		status, body := fixture.uploadWith(t, "member", channelID, "clip.bin", testCase.body, fields)
		if status != http.StatusCreated {
			t.Errorf("%s: status %d: %v", testCase.name, status, body)
			continue
		}
		if body["contentType"] != testCase.want {
			t.Errorf("%s: stored as %v, want %s", testCase.name, body["contentType"], testCase.want)
		}
		id, _ := body["id"].(string)
		if served := fixture.get(t, id, "member").Header.Get("Content-Type"); served != testCase.want {
			t.Errorf("%s: served as %q, want %s", testCase.name, served, testCase.want)
		}
	}
}

// The table holds the handler's bounds itself, so a row written any
// other way can't carry a length or a waveform it shouldn't.
func TestClipColumnChecks(t *testing.T) {
	fixture := setup(t)
	status, body := fixture.upload(t, "member", fixture.spaces.channelID, "notes.txt", []byte("words"))
	if status != http.StatusCreated {
		t.Fatalf("status %d: %v", status, body)
	}
	bars := bytes.Repeat([]byte{7}, files.WaveformBars)
	cases := []struct {
		name       string
		clip       *string
		durationMs *int32
		waveform   []byte
		allowed    bool
	}{
		{"a voice clip with everything", pointer("voice"), pointer(int32(42_000)), bars, true},
		{"a camera clip with a length", pointer("camera"), pointer(int32(3_600_000)), nil, true},
		{"not a clip", nil, nil, nil, true},
		{"an unknown kind", pointer("gif"), nil, nil, false},
		{"a length of zero", pointer("voice"), pointer(int32(0)), nil, false},
		{"a length over an hour", pointer("voice"), pointer(int32(3_600_001)), nil, false},
		{"a short waveform", pointer("voice"), nil, bars[:63], false},
		{"a waveform on a camera clip", pointer("camera"), nil, bars, false},
		{"a length without a clip", nil, pointer(int32(42_000)), nil, false},
		{"a waveform without a clip", nil, nil, bars, false},
	}
	for _, testCase := range cases {
		_, err := fixture.pool.Exec(context.Background(),
			`UPDATE files SET clip = $2, duration_ms = $3, waveform = $4 WHERE id = $1`,
			body["id"], testCase.clip, testCase.durationMs, testCase.waveform)
		if (err == nil) != testCase.allowed {
			t.Errorf("%s: allowed = %v, err = %v", testCase.name, testCase.allowed, err)
		}
	}
}

func pointer[T any](value T) *T { return &value }
