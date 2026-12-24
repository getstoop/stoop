package chat

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestStudioCapabilityContract(t *testing.T) {
	for _, cap := range []string{"three", "github"} {
		app := strings.Replace(markApp, "=== RULES ===", "=== CAPABILITIES ===\n[\""+cap+"\"]\n=== RULES ===", 1)
		if browserContract(app) == "" {
			t.Fatalf("unused capability %s passed browser contract", cap)
		}
	}
	if err := checkCapabilities([]string{"timeline", "media", "youtube", "github", "three"}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range [][]string{{"media"}, {"timeline", "youtube"}, {"timeline", "timeline"}, {"internet"}} {
		if checkCapabilities(bad) == nil {
			t.Errorf("accepted %v", bad)
		}
	}
	if checkIntent("Embed a YouTube video", markApp) == "" || checkIntent("play synchronized music clips", markApp) == "" {
		t.Error("accepted missing player")
	}
	if checkIntent("a list of our favorite YouTube links", markApp) != "" {
		t.Error("false positive")
	}
	app := strings.Replace(markApp, "=== RULES ===", "=== CAPABILITIES ===\n[\"timeline\",\"media\"]\n=== RULES ===", 1)
	if browserContract(app) == "" {
		t.Fatal("accepted missing surface")
	}
	app = strings.Replace(app, "<canvas>", `<div data-stoop-media></div><canvas>`, 1)
	if issue := browserContract(app); issue != "" {
		t.Fatal(issue)
	}
	if checkIntent("play audio without YouTube", app) != "" {
		t.Error("requested unwanted provider")
	}
	if checkIntent("play YouTube", app) == "" {
		t.Error("missing provider")
	}
	maker := &creationMaker{running: make(chan struct{}, 1)}
	if _, problem := maker.probeApp(t.Context(), app, nil); !strings.Contains(problem, "playback") {
		t.Fatal("missing playback", problem)
	}
	app = strings.Replace(app, "return s\n", `s.media={source:"a0",position:0,startedAt:arguments[5]};return s
`, 1)
	if _, problem := maker.probeApp(t.Context(), app, nil); problem != "" {
		t.Fatal(problem)
	}
}
func TestStudioCueValidation(t *testing.T) {
	caps := []string{"timeline", "media"}
	for _, raw := range []string{
		`{"media":null}`, `{"media":{"source":"a0","position":0,"startedAt":null}}`, `{"media":{"source":"v0","position":4.5,"startedAt":1780000000000,"end":9}}`,
	} {
		if _, err := readCue(json.RawMessage(raw), caps); err != nil {
			t.Error(err)
		}
	}
	for _, raw := range []string{
		`{"media":{"source":"https://example.org","position":0,"startedAt":null}}`,
		`{"media":{"source":"a0","position":21,"startedAt":null}}`,
		`{"media":{"source":"a0","position":-1,"startedAt":null}}`,
		`{"media":{"source":"a0","position":1,"startedAt":3}}`,
		`{"media":{"source":"a0","position":3,"end":2,"startedAt":null}}`,
		`{"media":{"source":"a0","position":0,"end":99,"startedAt":null}}`,
		`{"media":{"source":"a0","startedAt":null}}`,
		`{"media":{"source":"a0","position":0}}`,
		`{"media":{"source":"youtube:abcdefghijk","position":0,"startedAt":null}}`,
	} {
		if _, err := readCue(json.RawMessage(raw), caps); err == nil {
			t.Error("accepted", raw)
		}
	}
	yt := json.RawMessage(`{"media":{"source":"youtube:abcdefghijk","position":0,"startedAt":1780000000000}}`)
	if _, err := readCue(yt, append(caps, "youtube")); err != nil {
		t.Error(err)
	}
	if _, err := readCue(json.RawMessage(`{"media":"legacy"}`), nil); err != nil {
		t.Error(err)
	}
}
