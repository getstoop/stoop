package chat

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/kv"
	"github.com/getstoop/stoop/internal/rowid"
)

func TestStudioSharedDesktop(t *testing.T) {
	fixture := newSystemRows(t)
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": creationChatLine{"assistant", "// Counter" + countProgram}}}})
	}))
	defer model.Close()
	fixture.svc.EnableCreations(kv.NewMemory(nil), model.URL, "test", "", nil)
	type request = chatv1.StudioRequest
	run := func(actor context.Context, input *request) *chatv1.StudioResponse {
		t.Helper()
		input.SpaceId = fixture.spaceID
		out, err := fixture.svc.Studio(actor, connect.NewRequest(input))
		if err != nil {
			t.Fatalf("%s: %v", input.Operation, err)
		}
		if strings.Contains(out.Msg.DesktopJson, "function init") || strings.Contains(out.Msg.DesktopJson, `"state"`) {
			t.Fatal("exposed private program data")
		}
		return out.Msg
	}
	read := func(actor context.Context) *studioDesk {
		t.Helper()
		var desk studioDesk
		if err := json.Unmarshal([]byte(run(actor, &request{Operation: "get"}).DesktopJson), &desk); err != nil {
			t.Fatal(err)
		}
		return &desk
	}
	run(fixture.ada, &request{Operation: "start"})
	first := read(fixture.bea)
	if len(first.Windows) != 3 || len(first.find("field").View[2].Cells) != 81 {
		t.Fatal("bad starting desktop")
	}
	run(fixture.ada, &request{Operation: "play", AppId: "field", Revision: 1, Control: "cell", Input: "40"})
	game := read(fixture.bea).find("field")
	if game.View[2].Cells[40] != " " || game.By != "ada" {
		t.Fatal("first tile not safe or not synchronized")
	}
	for i, c := range game.View[2].Cells {
		if c == "✸" {
			t.Fatalf("exposed mine %d", i)
		}
	}
	if _, err := fixture.svc.Studio(fixture.bea, connect.NewRequest(&request{SpaceId: fixture.spaceID, Operation: "play", AppId: "field", Revision: 1, Control: "reset"})); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal("allowed stale action", err)
	}
	run(fixture.bea, &request{Operation: "play", AppId: "field", Revision: 2, Control: "flag"})
	if read(fixture.ada).find("field").View[3].Label != "Digging" || read(fixture.bea).find("field").View[3].Label != "Flagging" {
		t.Fatal("the tool choice should be personal")
	}
	run(fixture.bea, &request{Operation: "play", AppId: "records", Revision: 1, Control: "vote0"})
	album := read(fixture.ada).find("records").View[1]
	if album.Count != 1 || album.Active {
		t.Fatal("votes are shared but not attributed to the viewer")
	}
	design := first.design()
	frame := design.Frames["records"]
	frame.X -= 40
	design.Frames["records"] = frame
	design.Home = "field"
	design.Theme = "ink"
	data, _ := json.Marshal(design)
	run(fixture.bea, &request{Operation: "arrange", Revision: first.Layout, Input: string(data)})
	after := read(fixture.ada)
	if after.find("records").X != frame.X || after.Home != "field" || after.Theme != "ink" || after.find("field").Revision != 3 {
		t.Fatal("layout and game state must coexist")
	}
	log := run(fixture.ada, &request{Operation: "changes", AppId: "field"}).DesktopJson
	var events []spaceChange
	if err := json.Unmarshal([]byte(log), &events); err != nil || len(events) != 2 || events[0].By != "bea" || !strings.Contains(events[0].Summary, "home channel") {
		t.Fatal("expected creation and home change, without gameplay", log)
	}
	prop := run(fixture.ada, &request{Operation: "add", Input: "make a counter"})
	var proposal studioDesk
	if err := json.Unmarshal([]byte(prop.DesktopJson), &proposal); err != nil {
		t.Fatal(err)
	}
	id := proposal.Windows[3].ID
	trial := &request{Operation: "trial", SpaceId: fixture.spaceID, DraftId: prop.DraftId, AppId: id, Control: "inc"}
	if _, err := fixture.svc.Studio(fixture.bea, connect.NewRequest(trial)); err == nil {
		t.Fatal("other member could see draft")
	}
	if !strings.Contains(run(fixture.ada, trial).DesktopJson, `"value":"1"`) {
		t.Fatal("trial didn't run")
	}
	trial.Guest = true
	if !strings.Contains(run(fixture.ada, trial).DesktopJson, `"label":"Guest"`) {
		t.Fatal("can't try a second player")
	}
	if !strings.Contains(run(fixture.ada, &request{Operation: "trial", DraftId: prop.DraftId}).DesktopJson, `"value":"2"`) {
		t.Fatal("guest move didn't reach the first preview player")
	}
	if len(read(fixture.bea).Windows) != 3 {
		t.Fatal("private proposal leaked")
	}
	if got := run(fixture.bea, &request{Operation: "changes"}).DesktopJson; strings.Contains(got, "ounter") || !strings.Contains(got, "theme to ink") || !strings.Contains(got, "rearranged") {
		t.Fatal("layout changes must be shared while drafts remain private", got)
	}
	run(fixture.bea, &request{Operation: "play", AppId: "records", Revision: 2, Control: "vote1"})
	run(fixture.ada, &request{Operation: "publish", DraftId: prop.DraftId})
	shared := read(fixture.bea)
	if shared.find(id).View[0].Value != "0" || shared.find("records").Revision != 3 {
		t.Fatal("trial was applied or concurrent move was lost")
	}
	run(fixture.bea, &request{Operation: "play", AppId: id, Revision: 1, Control: "inc", Guest: true})
	if w := read(fixture.ada).find(id); w.By != "bea" || w.View[0].Value != "1" {
		t.Fatal("generated game did not use the signed-in player")
	}
	if _, err := fixture.svc.Studio(fixture.cat, connect.NewRequest(&request{Operation: "get", SpaceId: rowid.New()})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal("accepted invalid membership", err)
	}
}
