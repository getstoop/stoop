package files

import (
	"encoding/base64"
	"errors"
	"strconv"
)

// The kinds of clip: a recording made in the composer.
const (
	ClipVoice  = "voice"
	ClipCamera = "camera"
	ClipScreen = "screen"
)

const (
	// maxClipDurationMs is an hour.
	maxClipDurationMs = 3_600_000
	// WaveformBars is how many loudness values a voice clip carries, one
	// byte each.
	WaveformBars = 64
)

// clipFields are an upload's optional clip form fields, as the sender's
// device gave them (docs/architecture/files.md → Clips). The zero value
// is a file that is not a clip.
type clipFields struct {
	kind       string
	durationMs int32 // 0 when not given
	waveform   []byte
}

// parseClipFields reads clip, duration_ms and waveform through
// formValue. Without clip the other two are ignored. An error is the
// sentence for a 400.
func parseClipFields(formValue func(string) string) (clipFields, error) {
	fields := clipFields{kind: formValue("clip")}
	switch fields.kind {
	case "":
		return clipFields{}, nil
	case ClipVoice, ClipCamera, ClipScreen:
	default:
		return clipFields{}, errors.New("clip must be voice, camera or screen")
	}
	if value := formValue("duration_ms"); value != "" {
		durationMs, err := strconv.Atoi(value)
		if err != nil || durationMs < 1 || durationMs > maxClipDurationMs {
			return clipFields{}, errors.New("duration_ms must be a whole number from 1 to 3600000")
		}
		fields.durationMs = int32(durationMs)
	}
	if value := formValue("waveform"); value != "" {
		if fields.kind != ClipVoice {
			return clipFields{}, errors.New("waveform is only for a voice clip")
		}
		waveform, err := base64.StdEncoding.DecodeString(value)
		if err != nil || len(waveform) != WaveformBars {
			return clipFields{}, errors.New("waveform must be base64 of exactly 64 bytes")
		}
		fields.waveform = waveform
	}
	return fields, nil
}

// columns are the fields as the files row stores them: NULL for what
// was not sent.
func (fields clipFields) columns() (clip *string, durationMs *int32, waveform []byte) {
	if fields.kind == "" {
		return nil, nil, nil
	}
	if fields.durationMs > 0 {
		durationMs = &fields.durationMs
	}
	return &fields.kind, durationMs, fields.waveform
}

// contentType is the type to store for a clip whose bytes sniffed as
// sniffed. A recording of sound alone in an MP4 container carries the
// same brands as a video, so a voice clip that sniffed as video/mp4 is
// audio/mp4. Every other pair is left as sniffed: the field never makes
// a file something its bytes are not.
func (fields clipFields) contentType(sniffed string) string {
	if fields.kind == ClipVoice && sniffed == "video/mp4" {
		return "audio/mp4"
	}
	return sniffed
}
