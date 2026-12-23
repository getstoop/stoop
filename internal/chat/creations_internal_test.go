package chat

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/kv"
)

func TestSharedCreation(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.privateRoom(fixture.ada, fixture.bea)
	var calls atomic.Int32
	// Fail the first action once to exercise the model repair pass.
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		request, err := io.ReadAll(r.Body)
		if err != nil || r.Header.Get("Authorization") != "Bearer test-key" || strings.Contains(string(request), "private move") {
			t.Error("missing authentication or shared state was passed to provider")
		}
		code := `// Jar
function init(){return {item:""}}
function view(s,who){return [text(s.item||"Empty"),input("add","Title","Add"),text(who)]}
function act(s,who,id,v){s.item=v;return s}`
		switch calls.Add(1) {
		case 1:
			code = strings.Replace(code, "s.item=v", "throw Error()", 1)
		case 2:
		default:
			code = strings.Replace(code, `text(who)`, `text(who),button("clear","Clear")`, 1)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": creationChatLine{"assistant", code}}}})
	}))
	defer model.Close()
	type req = chatv1.RunCreationRequest
	run := func(person context.Context, input *req, want ...connect.Code) *chatv1.RunCreationResponse {
		t.Helper()
		input.ChannelId = fixture.channel.ID
		out, err := fixture.svc.RunCreation(person, connect.NewRequest(input))
		if len(want) > 0 {
			if connect.CodeOf(err) != want[0] {
				t.Fatalf("%s: want %v, got %v", input.Operation, want[0], err)
			}
			return nil
		}
		if err != nil {
			t.Fatalf("%s: %v", input.Operation, err)
		}
		return out.Msg
	}
	run(fixture.ada, &req{Operation: "generate", Prompt: "make a jar"}, connect.CodeFailedPrecondition)
	fixture.svc.EnableCreations(kv.NewMemory(nil), model.URL, "test", "test-key", nil)
	draft := run(fixture.ada, &req{Operation: "generate", Prompt: "make a jar"})
	if calls.Load() != 2 {
		t.Fatal("didn't repair a broken action")
	}
	run(fixture.bea, &req{Operation: "preview", DraftId: draft.DraftId}, connect.CodeNotFound)
	trial := run(fixture.ada, &req{Operation: "preview", DraftId: draft.DraftId, Control: "add", Input: "test", Guest: true})
	if !strings.Contains(trial.ViewJson, "Guest") || !strings.Contains(trial.ViewJson, "test") {
		t.Fatal("missing trial", trial)
	}
	post := run(fixture.ada, &req{Operation: "publish", DraftId: draft.DraftId}).Message
	id := post.Id
	if post.CreationRevision != 1 || fixture.load(id).CreationRevision != 1 {
		t.Fatal("missing attachment")
	}
	run(fixture.ada, &req{Operation: "publish", DraftId: draft.DraftId}, connect.CodeNotFound)
	run(fixture.cat, &req{Operation: "view", MessageId: id}, connect.CodeNotFound)
	live := run(fixture.bea, &req{Operation: "view", MessageId: id})
	if !strings.Contains(live.ViewJson, "Empty") {
		t.Fatal("trial leaked", live)
	}
	change := run(fixture.bea, &req{Operation: "generate", MessageId: id, Prompt: "add clear"})
	run(fixture.ada, &req{Operation: "play", MessageId: id, Revision: 1, Control: "add", Input: "private move"})
	run(fixture.bea, &req{Operation: "play", MessageId: id, Revision: 1, Control: "add", Input: "stale"}, connect.CodeAborted)
	competing := run(fixture.ada, &req{Operation: "generate", MessageId: id, Prompt: "add clear"})
	run(fixture.bea, &req{Operation: "publish", MessageId: id, DraftId: change.DraftId})
	run(fixture.ada, &req{Operation: "publish", MessageId: id, DraftId: competing.DraftId}, connect.CodeAborted)
	live = run(fixture.ada, &req{Operation: "view", MessageId: id})
	if live.Revision != 3 || live.Version != 2 || live.Editor != "bea" || !strings.Contains(live.ViewJson, "private move") || !strings.Contains(live.ViewJson, "Clear") {
		t.Fatal("lost move or edit", live)
	}
	older := run(fixture.ada, &req{Operation: "previous", MessageId: id})
	if strings.Contains(older.ViewJson, "Clear") || !strings.Contains(older.ViewJson, "private move") {
		t.Fatal("bad restore", older)
	}
	run(fixture.ada, &req{Operation: "publish", MessageId: id, DraftId: older.DraftId})
	if err := fixture.removePerson(fixture.ada, fixture.bea); err != nil {
		t.Fatal(err)
	}
	run(fixture.bea, &req{Operation: "play", MessageId: id, Revision: 4, Control: "add", Input: "not allowed"}, connect.CodeNotFound)
	if err := fixture.remove(fixture.ada, id); err != nil {
		t.Fatal(err)
	}
	run(fixture.ada, &req{Operation: "view", MessageId: id}, connect.CodeNotFound)
	var count int
	if err := fixture.pool.QueryRow(fixture.ada, "SELECT count(*) FROM creation_versions WHERE message_id=$1", id).Scan(&count); err != nil || count != 0 {
		t.Fatalf("versions after delete: %d %v", count, err)
	}
	if calls.Load() != 4 {
		t.Fatal("unexpected model call", calls.Load())
	}
}
