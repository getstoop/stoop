package chat

import "testing"

// A message with no text is previewed by its first file's label: a clip
// reads as its kind and length, anything else as before.
func TestClipPreviewWording(t *testing.T) {
	cases := []struct {
		name string
		file FileRecord
		want string
	}{
		{"voice clip", FileRecord{Name: "clip.m4a", Clip: clipVoice, DurationMs: 42_000}, "📎 Voice clip, 0:42"},
		{"camera clip", FileRecord{Name: "clip.mp4", Clip: clipCamera, DurationMs: 18_000}, "📎 Camera clip, 0:18"},
		{"screen recording", FileRecord{Name: "clip.mp4", Clip: clipScreen, DurationMs: 151_000}, "📎 Screen recording, 2:31"},
		{"voice clip, length unknown", FileRecord{Name: "clip.m4a", Clip: clipVoice}, "📎 Voice clip"},
		{"camera clip, length unknown", FileRecord{Name: "clip.mp4", Clip: clipCamera}, "📎 Camera clip"},
		{"screen recording, length unknown", FileRecord{Name: "clip.mp4", Clip: clipScreen}, "📎 Screen recording"},
		{"to the nearest second", FileRecord{Clip: clipVoice, DurationMs: 59_500}, "📎 Voice clip, 1:00"},
		{"shorter than a second", FileRecord{Clip: clipVoice, DurationMs: 200}, "📎 Voice clip, 0:01"},
		{"the longest", FileRecord{Clip: clipScreen, DurationMs: 3_600_000}, "📎 Screen recording, 60:00"},
		{"a plain file", FileRecord{Name: "report.pdf"}, "📎 report.pdf"},
		{"a plain file with a stray duration", FileRecord{Name: "report.pdf", DurationMs: 42_000}, "📎 report.pdf"},
		{"an expired file", FileRecord{Expired: true}, "📎 Expired attachment"},
		{"an expired clip", FileRecord{Expired: true, Clip: clipVoice, DurationMs: 42_000}, "📎 Expired attachment"},
	}
	for _, testCase := range cases {
		if got := previewText("", testCase.file.label()); got != testCase.want {
			t.Errorf("%s: preview = %q, want %q", testCase.name, got, testCase.want)
		}
	}
	// Text wins over any file.
	if got := previewText("listen to this", FileRecord{Clip: clipVoice}.label()); got != "listen to this" {
		t.Errorf("preview with text = %q", got)
	}
}
