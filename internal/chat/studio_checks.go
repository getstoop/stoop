package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"connectrpc.com/connect"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/rowid"
)

func studioPayload(value any) (*connect.Response[chatv1.StudioResponse], error) {
	b, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.StudioResponse{DesktopJson: string(b)}), nil
}

// Replays always start fresh and use invented players. Neither model nor
// synthetic browser tests get live inputs or member data.
func (m *creationMaker) replayApp(ctx context.Context, source string, events []appEvent) ([]json.RawMessage, error) {
	people := []string{"Alex", "Sam"}
	in := creationInput{Who: people[0], People: people}
	first, err := m.run(ctx, source, in)
	if err != nil {
		return nil, err
	}
	states := []json.RawMessage{first.State}
	for _, e := range events {
		if e.Actor < 0 || e.Actor >= len(people) || !e.valid() {
			return nil, creationIssue("invalid example")
		}
		body, _ := json.Marshal(map[string]any{"type": e.Type, "data": e.Data})
		in.State, in.Who, in.ID, in.Value = states[len(states)-1], people[e.Actor], "dispatch", string(body)
		result, err := m.run(ctx, source, in)
		if err != nil {
			return nil, err
		}
		states = append(states, result.State)
	}
	return states, nil
}

// The replacement's own examples can omit a removed action. Independently
// exercise the last published examples, including previously ignored moves.
func (m *creationMaker) regression(ctx context.Context, base, next string) string {
	if !isApp(base) {
		return ""
	}
	old, err := parseApp(base)
	if err != nil {
		return "The previous version's examples are unreadable"
	}
	before, err := m.replayApp(ctx, base, old.examples)
	if err != nil {
		return "The previous version's examples did not run"
	}
	after, err := m.replayApp(ctx, next, old.examples)
	if err != nil {
		return "The new program could not run the previous version's examples. Keep its actions compatible"
	}
	for i := 1; i < len(before); i++ {
		if (string(before[i-1]) != string(before[i])) != (string(after[i-1]) != string(after[i])) {
			return fmt.Sprintf("Previous action %d changed from accepted to ignored or vice versa. Preserve previous action types and payloads", i)
		}
	}
	return ""
}

func (m *creationMaker) appFixtures(ctx context.Context, p studioDraft) (*connect.Response[chatv1.StudioResponse], error) {
	app, err := parseApp(p.source)
	if err != nil {
		return nil, creationInvalid("choose a custom app preview")
	}
	states, err := m.replayApp(ctx, p.source, app.examples)
	if err != nil {
		return nil, creationInvalid("the two-player rehearsal failed")
	}
	previous := 0
	if p.checkPrevious {
		if old, err := parseApp(p.base); err == nil {
			previous = len(old.examples)
		}
	}
	for i := range states {
		states[i] = publicAppState(states[i])
	}
	return studioPayload(map[string]any{"version": app.client.Version, "states": states, "events": app.examples, "previous": previous})
}

// Reopen a saved Stoop program as a fresh, private app. No model request,
// shared data, author IDs or draft IDs are imported with the program.
func (m *creationMaker) importStudio(ctx context.Context, r *chatv1.StudioRequest, user string) (studioDraft, error) {
	if r.AppId != "" || r.DraftId != "" || (r.Provider != "" && r.Provider != "openai") {
		return studioDraft{}, creationInvalid("open saved source in a new app channel")
	}
	if m.throttle != nil {
		if ok, err := m.throttle.Allow(ctx, user); err != nil || !ok {
			return studioDraft{}, creationInvalid("give it a minute before making more drafts")
		}
	}
	code := strings.ReplaceAll(strings.TrimSpace(r.Input), "\r\n", "\n")
	if why := browserContract(code); why != "" {
		return studioDraft{}, creationInvalid(why)
	}
	title, why := m.probeApp(ctx, code, nil)
	if why != "" {
		return studioDraft{}, creationInvalid(why)
	}
	return studioDraft{owner: user, space: r.SpaceId, id: rowid.New(), provider: r.Provider, source: code, title: title}, nil
}

// The displayed private source is the input to the next edit. Keep p.base
// pointing at the live version so publishing still detects other editors.
func (m *creationMaker) reviseStudio(ctx context.Context, r *chatv1.StudioRequest, user string, d *studioDesk) (studioDraft, error) {
	p, ok, err := m.proposals.Get(ctx, r.DraftId)
	if err != nil {
		return studioDraft{}, err
	}
	if !ok || p.owner != user || p.space != r.SpaceId || p.provider != r.Provider || !p.channel || p.restoring || p.source == "" || (r.AppId != "" && r.AppId != p.id) {
		return studioDraft{}, creationInvalid("open your own current preview with its original model")
	}
	live := d.find(p.id)
	if (live == nil && p.base != "") || (live != nil && live.Source != p.base) {
		return studioDraft{}, studioConflict()
	}
	current := p.trial.find(p.id)
	if current == nil {
		return studioDraft{}, creationInvalid("make a fresh preview")
	}
	app := isApp(p.source)
	reason := strings.TrimSpace(r.Input)
	if r.Operation == "repair" {
		if !app {
			return studioDraft{}, creationInvalid("choose a custom app to repair")
		}
		// Fixed diagnostics only. Actual browser errors may contain private data.
		reason = "The browser preview crashed, was blank, or stopped updating during a two-player replay. Check initialization, DOM access and every state change."
		if r.Control == "interaction" {
			reason = "A browser example did not trigger exactly one expected action. Attach handlers and render immediately. The document has already loaded. Verify selectors and events on narrow and wide layouts. Open any hidden panels separately for each player."
		} else if r.Control == "surface" {
			reason = "The browser could not find one visible, correctly sized data-stoop-media player during playback. Keep the player visible even at 390x460 and reserve the minimum size."
		}
	} else if reason == "" || len(reason) > 3000 {
		return studioDraft{}, creationInvalid("describe a short change to this preview")
	}
	gen, err := m.provider(p.provider)
	if err != nil {
		return studioDraft{}, err
	}
	p.source, p.title, err = gen.generateProgram(ctx, user, reason, p.source, current.State, app)
	if err == nil && p.checkPrevious {
		if why := m.regression(ctx, p.base, p.source); why != "" {
			err = creationInvalid(why)
		}
	}
	return p, err
}
