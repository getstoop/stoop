package chat

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
)

// Programs may request named capabilities, never executable adapters or
// network origins. This inventory also drives the model and the editor.
type studioCapability struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description"`
}
type studioAsset struct {
	Source  string `json:"source"`
	Kind    string `json:"kind"`
	Title   string `json:"title"`
	Seconds int    `json:"seconds"`
}

var studioCapabilities = []studioCapability{
	{"three", "3D graphics", "Three.js r180 in the sandbox for interactive 3D scenes. No remote assets."},
	{"github", "GitHub issues", "Read open issues from a public repository chosen by the channel. Decisions stay in Stoop."},
	{"timeline", "Shared time", "Server time in milliseconds, synchronized positions and clip boundaries."},
	{"media", "Audio & video", "Stoop plays catalog assets through a host-owned surface. Sound may need a local tap."},
	{"youtube", "YouTube", "Embedded video IDs only. Each viewer connects separately. Availability and playback restrictions apply."},
}
var studioAssets = []studioAsset{
	{"v0", "video", "Apollo 11 · NASA", 45},
	{"a0", "audio", "Für Elise · Beethoven", 20},
	{"a1", "audio", "Eine kleine Nachtmusik · Mozart", 20},
	{"a2", "audio", "Spring · Vivaldi", 20},
	{"a3", "audio", "The Stars and Stripes Forever · Sousa", 20},
	{"a4", "audio", "Nocturne Op. 55 No. 2 · Chopin", 20},
}

func capabilityInstructions() string {
	capabilities, _ := json.Marshal(studioCapabilities)
	a, _ := json.Marshal(studioAssets)
	return "\nAvailable capabilities: " + string(capabilities) + "\nCatalog, available to all apps: " + string(a) + "\n"
}

func checkCapabilities(ids []string) error {
	for i, id := range ids {
		if slices.Contains(ids[:i], id) || !slices.ContainsFunc(studioCapabilities, func(c studioCapability) bool { return c.ID == id }) {
			return creationIssue("Use each listed Stoop capability at most once. Unknown capabilities are unavailable")
		}
	}
	if slices.Contains(ids, "youtube") && !slices.Contains(ids, "media") || slices.Contains(ids, "media") && !slices.Contains(ids, "timeline") {
		return creationIssue("youtube requires media and media requires timeline")
	}
	return nil
}

var ytSource = regexp.MustCompile("^youtube:[A-Za-z0-9_-]{11}$")

type studioCue struct {
	Source    string          `json:"source"`
	Position  *float64        `json:"position"`
	StartedAt json.RawMessage `json:"startedAt"`
	End       *float64        `json:"end"`
}

func readCue(state json.RawMessage, caps []string) (*studioCue, error) {
	if !slices.Contains(caps, "media") {
		return nil, nil
	}
	var stateData struct {
		Media *studioCue `json:"media"`
	}
	invalid := creationIssue("state.media must be null or a catalog source with numeric position in seconds, startedAt null or epoch milliseconds, and optional end in seconds")
	if json.Unmarshal(state, &stateData) != nil {
		return nil, invalid
	}
	cue := stateData.Media
	if cue == nil {
		return nil, nil
	}
	max := float64(86400)
	if !slices.Contains(caps, "youtube") || !ytSource.MatchString(cue.Source) {
		i := slices.IndexFunc(studioAssets, func(a studioAsset) bool { return cue.Source == a.Source })
		if i < 0 {
			return nil, creationIssue("Unknown media source. Use an exact catalog source or declare youtube and use youtube: plus an 11-character ID")
		}
		max = float64(studioAssets[i].Seconds)
	}
	if cue.End != nil {
		if *cue.End <= 0 || *cue.End > max {
			return nil, invalid
		}
		max = *cue.End
	}
	// A missing startedAt is not a paused cue. The client requires JSON null.
	if string(cue.StartedAt) != "null" {
		var epoch int64
		if json.Unmarshal(cue.StartedAt, &epoch) != nil || epoch < 1000000000000 || epoch > 9999999999999 {
			return nil, invalid
		}
	}
	if cue.Position == nil || *cue.Position < 0 || *cue.Position > max {
		return nil, invalid
	}
	return cue, nil
}

// The original request, not the generated examples, defines required effects.
// Keep these checks narrow so words inside an unrelated brief don't require media.
var playbackIntent = regexp.MustCompile(`(?i)\b((?:play|playing|sync|synced|synchronized|embedded|embed|stream|watch|listen to) (?:a |the |an |short |real |actual |shared |synchronized |embedded )*(?:youtube|audio|music|videos?|songs?|clips?|tracks?)|(?:youtube|music|audio|video|media) (?:player|playback|clips?|watch party|embed))\b`)
var excludedProvider = regexp.MustCompile(`(?i)\b(?:no|avoid|without|remove|instead of|don't use) youtube\b`)
var youtubeIntent = regexp.MustCompile(`(?i)\b(youtube|youtu\.be)\b`)

func checkIntent(request, source string) string {
	request = excludedProvider.ReplaceAllString(request, "")
	if !playbackIntent.MatchString(request) {
		return ""
	}
	program, err := parseApp(source)
	if err != nil {
		return err.Error()
	}
	if !slices.Contains(program.client.Capabilities, "media") {
		return "The request calls for real playback. Declare timeline and media, reserve data-stoop-media and drive state.media in RULES. A clock, mockup or external link alone is insufficient"
	}
	if youtubeIntent.MatchString(request) && !slices.Contains(program.client.Capabilities, "youtube") {
		return "The request requires the youtube capability and a working youtube:ID example"
	}
	return ""
}

func validateMediaExamples(program appProgram, states []json.RawMessage) string {
	if !slices.Contains(program.client.Capabilities, "media") {
		return ""
	}
	playing, youtube := false, false
	for i, state := range states {
		cue, err := readCue(state, program.client.Capabilities)
		if err != nil {
			return fmt.Sprintf("Media state %d: %s", i, err)
		}
		if cue == nil {
			continue
		}
		if string(cue.StartedAt) != "null" {
			playing = true
		}
		if ytSource.MatchString(cue.Source) {
			youtube = true
		}
	}
	if !playing {
		return "Show real playback in EXAMPLES. At least one state.media must be playing with startedAt set to now"
	}
	if slices.Contains(program.client.Capabilities, "youtube") && !youtube {
		return "Include a working example setting state.media.source to youtube: followed by a valid video ID"
	}
	return ""
}
