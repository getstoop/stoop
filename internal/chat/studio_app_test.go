package chat

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/kv"
)

const markApp = `=== TITLE ===
Shared marks
=== RULES ===
function init(){return {marks:[]}}
function act(s,who,type,data,people){
 if (type==='mark' && people.includes(who) && Number.isInteger(data.x)) s.marks.push([who,data.x]);
 return s
}
=== EXAMPLES ===
[{"actor":0,"type":"mark","data":{"x":1},"ui":[{"op":"click","selector":"canvas"}]},{"actor":1,"type":"mark","data":{"x":2}}]
=== HTML ===
<canvas></canvas>
=== CSS ===
canvas { background: olive }
=== JS ===
stoop.onChange(()=>{document.title=String(stoop.state.marks.length)});
document.querySelector("canvas").onclick=e=>stoop.dispatch("mark",{x:Math.round(e.clientX)});`

func TestStudioAppValidation(t *testing.T) {
	maker := &creationMaker{running: make(chan struct{}, 1)}
	ctx := context.Background()
	if issue := browserContract(markApp); issue != "" {
		t.Fatal(issue)
	}
	for _, test := range []struct{ from, to, diagnostic string }{
		{"<canvas>", "<script></script><canvas>", "script tags"},
		{`"ui"`, `"extra"`, "top-level"},
		{"onChange", "other", "stoop.onChange"},
		{"stoop.", "stope.", "stoop.dispatch"},
	} {
		if issue := browserContract(strings.ReplaceAll(markApp, test.from, test.to)); !strings.Contains(issue, test.diagnostic) {
			t.Errorf("replacing %q, wanted %q in diagnostic, got %q", test.from, test.diagnostic, issue)
		}
	}
	if title, why := maker.probeApp(ctx, markApp, nil); title != "Shared marks" || why != "" {
		t.Fatal(title, why)
	}
	if _, why := maker.probeApp(ctx, markApp, json.RawMessage(`{"other":[]}`)); why == "" {
		t.Fatal("accepted broken edit on existing data")
	}
	if why := maker.probe(ctx, markApp, nil); why == "" {
		t.Fatal("accepted app through standard generation")
	}
	renamed := strings.ReplaceAll(markApp, "mark", "stamp")
	if _, why := maker.probeApp(ctx, renamed, nil); why != "" {
		t.Fatal("new isolated tests should pass", why)
	}
	if maker.regression(ctx, markApp, renamed) == "" {
		t.Fatal("new tests hid a removed action")
	}
	for _, test := range []struct{ from, to string }{
		{"=== HTML ===", "=== BODY ==="},
		{"document.querySelector", "bad syntax!"},
		{`"actor":1`, `"actor":0`},
		{"type==='mark'", "false"},
		{"return s\n", "throw Error('hidden diagnostic')\n"},
		{"marks:[]", "marks:'a'.repeat(33000)"},
	} {
		if _, why := maker.probeApp(ctx, strings.Replace(markApp, test.from, test.to, 1), nil); why == "" || strings.Contains(why, "hidden diagnostic") {
			t.Errorf("unexpected result for %q: %q", test.to, why)
		}
	}
	for _, value := range []string{`{"type":"mark","data":[]}`, `{"type":"","data":{}}`, `{}`, `{"type":"mark","data":{"v":"` + strings.Repeat("x", maxAppEvent) + `"}}`} {
		if _, err := runApp(ctx, markApp, creationInput{ID: "dispatch", Value: value}); err == nil {
			t.Error("accepted invalid event")
		}
	}
}

func TestStudioSimultaneousChoices(t *testing.T) {
	ctx := t.Context()
	maker := &creationMaker{running: make(chan struct{}, 1)}
	src := strings.Replace(markApp, "s.marks.push([who,data.x]);", `{
   if (!s.__stoopServer) {
     s.__stoopServer={who,x:data.x};s.locked=who;s.__stoopRound=1;
   } else if (s.locked!==who) {
     s.marks=[s.__stoopServer.x,data.x];delete s.__stoopServer;delete s.locked;s.__stoopRound++;
   }
 }`, 1)
	program, err := parseApp(src)
	if err != nil {
		t.Fatal(err)
	}
	states, err := maker.replayApp(ctx, src, program.examples)
	if err != nil {
		t.Fatal(err)
	}
	desk := studioDesk{Windows: []studioWindow{{Source: src, State: states[1]}}}
	for _, who := range []string{"Alex", "Sam", "Spectator"} {
		response, err := maker.renderStudio(ctx, desk, who, 1, []string{"Alex", "Sam", "Spectator"})
		if err != nil {
			t.Fatal(err)
		}
		body := response.Msg.DesktopJson
		if strings.Contains(body, "__stoopServer") || !strings.Contains(body, `"locked":"Alex"`) || !strings.Contains(body, `"__stoopRound":1`) {
			t.Errorf("unexpected pending snapshot for %s: %s", who, body)
		}
	}
	if !strings.Contains(string(desk.Windows[0].State), "__stoopServer") {
		t.Fatal("render consumed the pending move")
	}
	fixtures, err := maker.appFixtures(ctx, studioDraft{source: src})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(fixtures.Msg.DesktopJson, "__stoopServer") || !strings.Contains(fixtures.Msg.DesktopJson, `"marks":[1,2]`) {
		t.Fatal("browser replay should see only resolved moves", fixtures.Msg.DesktopJson)
	}
}

func TestStudioCustomApp(t *testing.T) {
	fixture := newSystemRows(t)
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Messages []creationChatLine }
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Messages) < 2 || req.Messages[0].Content != appInstructions {
			t.Error("wrong instructions")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		program := markApp
		switch len(req.Messages) {
		case 2:
			// A syntactically valid bundle can hide its rendering code in inert HTML.
			program = strings.Replace(markApp, "<canvas>", "<script>render()</script><canvas>", 1)
		case 4:
			if !strings.Contains(req.Messages[3].Content, "script tags") {
				t.Error("missing repair feedback")
			}
		default:
			if len(req.Messages) != 3 || req.Messages[1].Content != markApp {
				t.Error("edit must supply only previous source and request")
			}
			program = strings.Replace(program, "olive", "plum", 1)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": creationChatLine{"assistant", program}}}})
	}))
	defer model.Close()
	fixture.svc.EnableCreations(kv.NewMemory(nil), model.URL, "test", "", nil)
	type request = chatv1.StudioRequest
	issue := func(actor context.Context, input *request) (*connect.Response[chatv1.StudioResponse], error) {
		input.SpaceId = fixture.spaceID
		return fixture.svc.Studio(actor, connect.NewRequest(input))
	}
	var draft string
	run := func(actor context.Context, input *request) studioWindow {
		t.Helper()
		out, err := issue(actor, input)
		if err != nil {
			t.Fatalf("%s: %v", input.Operation, err)
		}
		if out.Msg.DraftId != "" {
			draft = out.Msg.DraftId
		}
		var desk studioDesk
		if err = json.Unmarshal([]byte(out.Msg.DesktopJson), &desk); err != nil {
			t.Fatal(err)
		}
		window := desk.Windows[len(desk.Windows)-1]
		if window.Source != "" || window.Previous != "" || window.State != nil || strings.Contains(out.Msg.DesktopJson, "function act(") {
			t.Fatal("private source in player response")
		}
		return window
	}
	// Creating the first app in a new space must not seed a desktop.
	preview := run(fixture.ada, &request{Operation: "build", Input: "Start a collaborative drawing"})
	id := preview.ID
	if preview.App == nil || !slices.Equal(preview.App.People, []string{"ada", "Guest"}) || len(preview.App.Version) != 64 {
		t.Fatal("bad preview")
	}
	inspect := &request{Operation: "inspect", DraftId: draft}
	if _, err := issue(fixture.bea, inspect); err == nil {
		t.Fatal("leaked another member's preview")
	}
	raw, err := issue(fixture.ada, inspect)
	var exported struct{ Source string }
	if err != nil || json.Unmarshal([]byte(raw.Msg.DesktopJson), &exported) != nil || exported.Source != markApp {
		t.Fatal("wrong source", err)
	}
	check := &request{Operation: "verify", DraftId: draft}
	if _, err = issue(fixture.bea, check); err == nil {
		t.Fatal("another member ran the draft")
	}
	fixtures, err := issue(fixture.ada, check)
	if err != nil || !strings.Contains(fixtures.Msg.DesktopJson, "Alex") || !strings.Contains(fixtures.Msg.DesktopJson, "Sam") || strings.Contains(fixtures.Msg.DesktopJson, "ada") {
		t.Fatal("rehearsal needs synthetic users", err)
	}
	original := draft
	repair := &request{Operation: "repair", DraftId: original, Control: "interaction"}
	if _, err = issue(fixture.bea, repair); err == nil {
		t.Fatal("another member repaired the draft")
	}
	repaired := run(fixture.ada, repair)
	if draft == original || repaired.App.Version == preview.App.Version {
		t.Fatal("repair must be a new private candidate")
	}
	draft = original
	const move = `{"type":"mark","actor":0,"data":{"who":"ada","x":17}}`
	trial := run(fixture.ada, &request{Operation: "trial", AppId: id, DraftId: draft, Guest: true, Control: "dispatch", Input: move})
	if trial.App.Me != "Guest" || !strings.Contains(string(trial.App.State), `"Guest"`) {
		t.Fatal("private trial failed")
	}
	if preview.ChatID != "" {
		t.Fatal("a private draft got a live conversation")
	}
	live := run(fixture.ada, &request{Operation: "publish", DraftId: draft, Input: "Draw a line together"})
	if live.ChatID == "" {
		t.Fatal("missing chat ID")
	}
	if public, app, err := fixture.svc.PublicView(fixture.ada, fixture.spaceID, live.ChatID); err != nil || !public || !app {
		t.Fatal("live app missing from view lookup", err)
	}
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: live.ChatID, Content: "Still here after restore"})
	if live.ID != id {
		t.Fatal("didn't create the requested channel")
	}
	if _, err = issue(fixture.ada, &request{Operation: "here", AppId: "field"}); err == nil {
		t.Fatal("unrequested desktop activities created")
	}
	here := &request{Operation: "here", AppId: id}
	if _, err = issue(fixture.ada, here); err != nil {
		t.Fatal(err)
	}
	room, err := issue(fixture.bea, here)
	if err != nil || room.Msg.DesktopJson != `["ada","bea"]` {
		t.Fatal("missing channel presence", err)
	}
	if live.App.Version != preview.App.Version || !slices.Contains(live.App.People, "bea") || strings.Contains(string(live.App.State), "Guest") {
		t.Fatal("publish did not install a fresh copy")
	}
	input := &request{Operation: "play", AppId: id, Revision: live.Revision, Control: "dispatch", Input: move, Guest: true}
	played := run(fixture.bea, input)
	if _, err = issue(fixture.ada, input); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal("allowed stale action", err)
	}
	read := run(fixture.ada, &request{Operation: "get"})
	if played.App.Me != "bea" || read.App.Me != "ada" || read.Revision != played.Revision || !strings.Contains(string(read.App.State), `"bea"`) || strings.Contains(string(read.App.State), `"ada"`) {
		t.Fatal("wrong author or unsynchronized state", string(read.App.State))
	}
	run(fixture.ada, &request{Operation: "edit", AppId: id, Input: "Try plum"})
	otherDraft := draft
	run(fixture.bea, &request{Operation: "edit", AppId: id, Input: "Use plum as the background"})
	tests, err := issue(fixture.bea, &request{Operation: "verify", DraftId: draft})
	if err != nil || !strings.Contains(tests.Msg.DesktopJson, `"previous":2`) || strings.Contains(tests.Msg.DesktopJson, "bea") {
		t.Fatal("wrong edit rehearsal", err)
	}
	input.Revision = played.Revision
	concurrent := run(fixture.ada, input)
	updated := run(fixture.bea, &request{Operation: "publish", DraftId: draft})
	if updated.App.Version == live.App.Version || !strings.Contains(updated.App.CSS, "plum") || !updated.CanRestore {
		t.Fatal("edit did not install")
	}
	if string(updated.App.State) != string(concurrent.App.State) {
		t.Fatal("lost a move made during the preview")
	}
	if _, err = issue(fixture.ada, &request{Operation: "publish", DraftId: otherDraft}); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal("overwrote a newer version", err)
	}
	rawHistory, err := issue(fixture.ada, &request{Operation: "history", AppId: id})
	var versions []appVersion
	if err != nil || json.Unmarshal([]byte(rawHistory.Msg.DesktopJson), &versions) != nil || len(versions) != 1 || versions[0].Revision != concurrent.Revision || strings.Contains(rawHistory.Msg.DesktopJson, "marks\":[") {
		t.Fatal("wrong history", err)
	}
	recover := &request{Operation: "restoreDraft", AppId: id, Revision: versions[0].Revision, Control: "rewind"}
	run(fixture.ada, recover)
	input.Revision = updated.Revision
	later := run(fixture.bea, input)
	if _, err = issue(fixture.ada, &request{Operation: "publish", DraftId: draft}); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal("silently rewound a new move", err)
	}
	current := run(fixture.ada, &request{Operation: "restoreDraft", AppId: id, Revision: versions[0].Revision})
	if string(current.App.State) != string(later.App.State) {
		t.Fatal("code restore used historical data")
	}
	run(fixture.ada, &request{Operation: "publish", DraftId: draft})
	run(fixture.ada, recover)
	rewound := run(fixture.ada, &request{Operation: "publish", DraftId: draft})
	if string(rewound.App.State) != string(concurrent.App.State) {
		t.Fatal("data restore didn't use snapshot")
	}
	restored := run(fixture.ada, &request{Operation: "restore", AppId: id, Revision: rewound.Revision})
	if restored.App.Version != live.App.Version || string(restored.App.State) != string(concurrent.App.State) {
		t.Fatal("restoring the code changed the shared drawing")
	}
	if live.ChatID != updated.ChatID || live.ChatID != rewound.ChatID || live.ChatID != restored.ChatID {
		t.Fatal("updates replaced the conversation")
	}
	list, err := fixture.svc.ListMessages(fixture.ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: restored.ChatID}))
	if err != nil || len(list.Msg.Messages) != 1 || list.Msg.Messages[0].Content != "Still here after restore" {
		t.Fatal("chat was rewound", err)
	}
	log, err := issue(fixture.bea, &request{Operation: "changes", AppId: id})
	var changes []spaceChange
	if err != nil || json.Unmarshal([]byte(log.Msg.DesktopJson), &changes) != nil || len(changes) != 5 || changes[4].Note != "Draw a line together" || changes[3].By != "bea" || !strings.Contains(changes[1].Summary, "saved data") || strings.Contains(log.Msg.DesktopJson, "plum") {
		t.Fatal("wrong public changes", err, changes)
	}
}

func TestStudioIterativePreview(t *testing.T) {
	fixture := newSystemRows(t)
	purple := strings.Replace(markApp, "olive", "purple", 1)
	blue := strings.Replace(markApp, "olive", "blue", 1)
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Messages []creationChatLine }
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Messages) != 3 {
			t.Error("expected existing program and incremental change")
			http.Error(w, "invalid", 400)
			return
		}
		change := req.Messages[2].Content
		var code string
		switch {
		case strings.HasSuffix(change, "purple please") && req.Messages[1].Content == markApp:
			code = purple
		case strings.HasSuffix(change, "now blue") && req.Messages[1].Content == purple:
			code = blue
		case strings.HasSuffix(change, "try again") && req.Messages[1].Content == blue:
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
			return
		default:
			t.Error("edit did not use the displayed code")
			http.Error(w, "invalid", 400)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": creationChatLine{"assistant", code}}}})
	}))
	defer model.Close()
	fixture.svc.EnableCreations(kv.NewMemory(nil), model.URL, "test", "", nil)
	type req = chatv1.StudioRequest
	send := func(ctx context.Context, input *req) (*connect.Response[chatv1.StudioResponse], error) {
		input.SpaceId = fixture.spaceID
		return fixture.svc.Studio(ctx, connect.NewRequest(input))
	}
	run := func(input *req) (string, studioWindow) {
		t.Helper()
		res, err := send(fixture.ada, input)
		if err != nil {
			t.Fatal(input.Operation, err)
		}
		var desk studioDesk
		if err := json.Unmarshal([]byte(res.Msg.DesktopJson), &desk); err != nil || len(desk.Windows) != 1 {
			t.Fatal("wrong response", err)
		}
		return res.Msg.DraftId, desk.Windows[0]
	}
	if _, err := send(fixture.ada, &req{Operation: "import", Input: strings.Replace(markApp, "<canvas>", "<script></script><canvas>", 1)}); err == nil {
		t.Fatal("skipped browser contract")
	}
	first, initial := run(&req{Operation: "import", Input: markApp})
	for _, bad := range []*req{{Operation: "revise", DraftId: first, Input: "  "}, {Operation: "revise", DraftId: first, Provider: "openai", Input: "purple please"}, {Operation: "revise", DraftId: first, AppId: "note", Input: "purple please"}} {
		if _, err := send(fixture.ada, bad); err == nil {
			t.Fatal("wrong edit accepted")
		}
	}
	edit := &req{Operation: "revise", DraftId: first, Guest: true, Input: "purple please"}
	if _, err := send(fixture.bea, edit); err == nil {
		t.Fatal("another member could edit a private preview")
	}
	_, originalTrial := run(&req{Operation: "trial", AppId: initial.ID, Guest: true, DraftId: first, Control: "dispatch", Input: `{"type":"mark","data":{"x":18}}`})
	second, revision := run(edit)
	if second == first || revision.ID != initial.ID || revision.App.Me != "Guest" || !strings.Contains(revision.App.CSS, "purple") || string(revision.App.State) != string(originalTrial.App.State) {
		t.Fatal("lost private state or changed the wrong preview")
	}
	third, latest := run(&req{Operation: "revise", DraftId: second, Input: "now blue"})
	if latest.ID != initial.ID || !strings.Contains(latest.App.CSS, "blue") {
		t.Fatal("lost a follow-up")
	}
	if _, err := send(fixture.ada, &req{Operation: "revise", DraftId: third, Input: "try again"}); err == nil {
		t.Fatal("bad revision succeeded")
	}
	_, old := run(&req{Operation: "trial", DraftId: first})
	if old.App.Version != initial.App.Version || string(old.App.State) != string(originalTrial.App.State) {
		t.Fatal("original preview changed")
	}
	if r, err := send(fixture.bea, &req{Operation: "get"}); err != nil || r.Msg.DesktopJson != "" {
		t.Fatal("draft was made public")
	}
	_, live := run(&req{Operation: "publish", DraftId: third})
	if live.ID != initial.ID || live.App.Version != latest.App.Version || strings.Contains(string(live.App.State), "Guest") {
		t.Fatal("wrong version or private actions published")
	}
	if _, err := send(fixture.ada, &req{Operation: "revise", DraftId: second, Input: "now blue"}); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal("stale revision accepted", err)
	}
}

func TestPublicView(t *testing.T) {
	fixture := newSystemRows(t)
	if ok, app, err := fixture.svc.PublicView(fixture.ada, fixture.spaceID, fixture.channel.ID); err != nil || !ok || app {
		t.Fatal("wrong text channel visibility", err)
	}
	if ok, app, err := fixture.svc.PublicView(fixture.ada, fixture.spaceID, fixture.privateChannel("private")); err != nil || ok || app {
		t.Fatal("private channel visible", err)
	}
	if ok, app, err := fixture.svc.PublicView(fixture.ada, "elsewhere", fixture.channel.ID); err != nil || ok || app {
		t.Fatal("cross-space channel visible", err)
	}
}
