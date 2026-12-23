package chat

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

//go:embed studio_app_prompt.txt
var appTemplate string

var appInstructions = appTemplate + capabilityInstructions()

const appHeader = "=== TITLE ===\n"
const maxAppEvent = 2048
const maxAppSource = 85000

// Bundles are stored in the same versioned Source field as older programs.
// Only the client fragment and the current public state go to live players.
type appClient struct {
	Capabilities []string        `json:"capabilities,omitempty"`
	Version      string          `json:"version"`
	HTML         string          `json:"html"`
	CSS          string          `json:"css"`
	JS           string          `json:"js"`
	Me           string          `json:"me"`
	People       []string        `json:"people"`
	State        json.RawMessage `json:"state"`
}

// Simultaneous moves can be held by the rules until everyone has chosen.
// Keep this field out of all client snapshots, including the submitter's.
// It's game state, not a vault: the app's rules can reveal it on resolution.
func publicAppState(state json.RawMessage) json.RawMessage {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(state, &fields); err != nil || fields == nil {
		return json.RawMessage("{}")
	}
	if _, found := fields["__stoopServer"]; !found {
		return state
	}
	delete(fields, "__stoopServer")
	public, _ := json.Marshal(fields)
	return public
}

type appProgram struct {
	title, rules string
	examples     []appEvent
	client       appClient
}
type appEvent struct {
	Actor int             `json:"actor"`
	UI    []browserStep   `json:"ui,omitempty"`
	Type  string          `json:"type"`
	Data  json.RawMessage `json:"data"`
}

type browserStep struct {
	Op       string   `json:"op"`
	Selector string   `json:"selector"`
	Value    string   `json:"value,omitempty"`
	X        *float64 `json:"x,omitempty"`
	Y        *float64 `json:"y,omitempty"`
	ToX      *float64 `json:"toX,omitempty"`
	ToY      *float64 `json:"toY,omitempty"`
}

func (e appEvent) valid() bool {
	return strings.TrimSpace(e.Type) != "" && len(e.Type) <= 80 && len(e.Data) > 0 && e.Data[0] == '{' && len(e.Data) <= maxAppEvent
}
func isApp(source string) bool { return strings.HasPrefix(source, appHeader) }

// New bundles must include an actionable browser example. Old published
// bundles are still loadable and their server examples can be replayed.
func browserContract(source string) string {
	p, err := parseApp(source)
	if err != nil {
		return err.Error()
	}
	var issues []string
	if slices.Contains(p.client.Capabilities, "three") && !strings.Contains(p.client.JS, "THREE") {
		issues = append(issues, "Use the built-in THREE global in your 3D client")
	}
	if slices.Contains(p.client.Capabilities, "github") && !strings.Contains(p.client.JS, "github") {
		issues = append(issues, "Render the actual stoop.github feed and subscribe to updates")
	}
	if slices.Contains(p.client.Capabilities, "media") && !strings.Contains(p.client.HTML, "data-stoop-media") {
		issues = append(issues, "Reserve a visible empty div with data-stoop-media in HTML")
	}
	if strings.Contains(strings.ToLower(p.client.HTML), "<script") {
		issues = append(issues, "Remove ALL script tags from HTML. Put all rendering and event listeners in JS exactly once. Embedded scripts never run")
	}
	if !strings.Contains(p.client.JS, "stoop") || !strings.Contains(p.client.JS, "onChange") {
		issues = append(issues, "The only host API is spelled stoop (s-t-o-o-p). Check the spelling in every call. Read stoop.state, subscribe with stoop.onChange(render), call render() immediately and send actions with stoop.dispatch(type, data)")
	}
	if len(p.examples[0].UI) == 0 {
		issues = append(issues, `The first example object needs a top-level "ui":[{"op":"click","selector":"#go"}] alongside "type", "actor" and "data". Use a real selector. Never set type to ui`)
	}
	for _, example := range p.examples {
		for _, step := range example.UI {
			if step.Selector == "" || !slices.Contains([]string{"click", "fill", "drag"}, step.Op) {
				return "Each UI step needs op click, fill or drag and a real CSS selector"
			}
		}
	}
	return strings.Join(issues, ". ")
}
func parseApp(source string) (appProgram, error) {
	var p appProgram
	if !isApp(source) || len(source) > maxAppSource {
		return p, creationIssue("Use the exact app section headers, beginning with === TITLE ===")
	}
	rest := strings.TrimPrefix(source, appHeader)
	var tests string
	for _, part := range []struct {
		value *string
		next  string
	}{{&p.title, "RULES"}, {&p.rules, "EXAMPLES"}, {&tests, "HTML"}, {&p.client.HTML, "CSS"}, {&p.client.CSS, "JS"}} {
		value, tail, ok := strings.Cut(rest, "\n=== "+part.next+" ===\n")
		if !ok || strings.TrimSpace(value) == "" {
			return p, creationIssue("Provide all required sections in order using exact headers")
		}
		*part.value = strings.TrimSpace(value)
		rest = tail
	}
	if title, manifest, ok := strings.Cut(p.title, "\n=== CAPABILITIES ===\n"); ok {
		p.title = strings.TrimSpace(title)
		if json.Unmarshal([]byte(manifest), &p.client.Capabilities) != nil || p.client.Capabilities == nil {
			return p, creationIssue("CAPABILITIES must be a JSON array of names")
		}
		if err := checkCapabilities(p.client.Capabilities); err != nil {
			return p, err
		}
	}
	p.client.JS = strings.TrimSpace(rest)
	p.client.Version = fmt.Sprintf("%x", sha256.Sum256([]byte(source)))
	if _, err := pollLine(p.title, "title", 72); err != nil || strings.ContainsAny(p.title, "<>\r\n") || p.client.JS == "" {
		return p, creationIssue("Provide a short title and a complete client script")
	}
	if json.Unmarshal([]byte(tests), &p.examples) != nil || len(p.examples) < 2 || len(p.examples) > 8 {
		return p, creationIssue("EXAMPLES must be a JSON array with 2 to 8 actions")
	}
	return p, nil
}

// Run only the rules in a fresh bounded QuickJS guest. Neither application
// code nor action data can select the space, window, or authenticated actor.
func runApp(ctx context.Context, source string, in creationInput) (creationResult, error) {
	var out creationResult
	p, err := parseApp(source)
	if err != nil {
		return out, err
	}
	var e appEvent
	if in.ID != "" {
		if in.ID != "dispatch" || len(in.Value) > maxAppEvent || json.Unmarshal([]byte(in.Value), &e) != nil || !e.valid() {
			return out, creationIssue("Invalid action. Send a short type and a JSON object")
		}
	}
	args, err := json.Marshal([]any{in.State, in.Who, e.Type, e.Data, in.People, time.Now().UnixMilli()})
	if err != nil {
		return out, err
	}
	quoted, _ := json.Marshal(string(args))
	script := "(function(){'use strict';\n" + p.rules + "\n" + `
 const [s,who,type,data,people,now]=arguments;
 if(typeof init!=='function'||typeof act!=='function')throw Error();
 let state=s??init(people,now);
 if(type)state=act(state,who,type,data,people,now);
 return JSON.stringify(state);
})(...JSON.parse(` + string(quoted) + "))"
	result, err := evalGuest(ctx, script)
	if err != nil {
		return out, err
	}
	if len(result) == 0 || len(result) > 32768 || result[0] != '{' || !json.Valid([]byte(result)) {
		return out, creationIssue("Return a shared JSON object smaller than 32 KB")
	}
	out.State = json.RawMessage(result)
	if _, err := readCue(out.State, p.client.Capabilities); err != nil {
		return creationResult{}, err
	}
	return out, nil
}

// Check syntax without executing the client and run the supplied interactions
// as two synthetic users. No real membership or saved data is sent to a model.
func (m *creationMaker) probeApp(ctx context.Context, source string, existing json.RawMessage) (string, string) {
	p, err := parseApp(source)
	if err != nil {
		return "", err.Error()
	}
	js, _ := json.Marshal("\"use strict\";\n" + p.client.JS)
	if _, err = evalGuest(ctx, "new Function('stoop',"+string(js)+");'ok'"); err != nil {
		return "", "The client script could not compile as plain JavaScript"
	}
	people := []string{"Alex", "Sam"}
	in := creationInput{Who: people[0], People: people}
	v, err := m.run(ctx, source, in)
	if err != nil {
		return "", previewFailure("The application could not initialize", err)
	}
	// During an edit, exercise the new rules on a second, throwaway copy of
	// the live data. Simply returning the old JSON tests no application code.
	states := []json.RawMessage{v.State}
	replay := existing
	changed := false
	seen := [2]bool{}
	for i, e := range p.examples {
		if e.Actor < 0 || e.Actor > 1 || !e.valid() {
			return "", "Each example needs actor 0 or 1, a short type and a data object"
		}
		seen[e.Actor] = true
		if len(e.UI) > 8 {
			return "", "Use at most eight browser steps per example"
		}
		payload, _ := json.Marshal(map[string]any{"type": e.Type, "data": e.Data})
		in.State, in.ID, in.Who, in.Value = v.State, "dispatch", people[e.Actor], string(payload)
		v, err = m.run(ctx, source, in)
		if err != nil {
			return "", previewFailure(fmt.Sprintf("Example action %d failed", i+1), err)
		}
		states = append(states, v.State)
		changed = changed || string(in.State) != string(v.State)
		if len(replay) != 0 {
			migration := in
			migration.State = replay
			next, err := m.run(ctx, source, migration)
			if err != nil {
				return "", "The new actions failed on existing shared data. Preserve the previous state structure"
			}
			replay = next.State
		}
	}
	if !changed || !seen[0] || !seen[1] {
		return "", "Supply working examples for both players that change shared state"
	}
	if why := validateMediaExamples(p, states); why != "" {
		return "", why
	}
	return p.title, ""
}

func (s *Service) studioRoster(ctx context.Context, space, who string) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT u.username FROM space_members m JOIN users u ON u.id=m.user_id
 WHERE m.space_id=$1 AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
 ORDER BY (u.username=$2) DESC,u.username LIMIT 64`, space, who)
	if err != nil {
		return nil, err
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	if len(names) == 0 || names[0] != who {
		return nil, errors.New("no longer a member")
	}
	// Stable ordering for everyone in small spaces.
	slices.Sort(names)
	return names, nil
}

func studioInputLimit(source string) int {
	if isApp(source) {
		return maxAppEvent
	}
	return 600
}
