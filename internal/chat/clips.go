package chat

import (
	"fmt"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

// A clip is an attachment recorded in the composer. These are the kinds
// as the files module stores them.
const (
	clipVoice  = "voice"
	clipCamera = "camera"
	clipScreen = "screen"
)

// clipKind is a stored clip kind on the wire; unspecified for a file
// that is not a clip.
func clipKind(clip string) chatv1.ClipKind {
	switch clip {
	case clipVoice:
		return chatv1.ClipKind_CLIP_KIND_VOICE
	case clipCamera:
		return chatv1.ClipKind_CLIP_KIND_CAMERA
	case clipScreen:
		return chatv1.ClipKind_CLIP_KIND_SCREEN
	}
	return chatv1.ClipKind_CLIP_KIND_UNSPECIFIED
}

// clipLabel is how a preview names a clip: its kind and, when known, its
// length as m:ss ("Voice clip, 0:42"). "" for a file that is not a clip.
func clipLabel(clip string, durationMs int32) string {
	name := ""
	switch clip {
	case clipVoice:
		name = "Voice clip"
	case clipCamera:
		name = "Camera clip"
	case clipScreen:
		name = "Screen recording"
	default:
		return ""
	}
	if durationMs <= 0 {
		return name
	}
	// To the nearest second, and never 0:00 for a clip that has a length.
	seconds := max((durationMs+500)/1000, 1)
	return fmt.Sprintf("%s, %d:%02d", name, seconds/60, seconds%60)
}
