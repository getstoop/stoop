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
	f := newSystemRows(t)
	f.privateRoom(f.ada, f.bea)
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
	run := func(person context.Context, r *req, want ...connect.Code) *chatv1.RunCreationResponse {
		t.Helper()
		r.ChannelId = f.channel.ID
		out, err := f.svc.RunCreation(person, connect.NewRequest(r))
		if len(want) > 0 {
			if connect.CodeOf(err) != want[0] {
				t.Fatalf("%s: want %v, got %v", r.Operation, want[0], err)
			}
			return nil
		}
		if err != nil {
			t.Fatalf("%s: %v", r.Operation, err)
		}
		return out.Msg
	}
	run(f.ada, &req{Operation: "generate", Prompt: "make a jar"}, connect.CodeFailedPrecondition)
	f.svc.EnableCreations(kv.NewMemory(nil), model.URL, "test", "test-key", nil)
	d := run(f.ada, &req{Operation: "generate", Prompt: "make a jar"})
	if calls.Load() != 2 {
		t.Fatal("didn't repair a broken action")
	}
	run(f.bea, &req{Operation: "preview", DraftId: d.DraftId}, connect.CodeNotFound)
	trial := run(f.ada, &req{Operation: "preview", DraftId: d.DraftId, Control: "add", Input: "test", Guest: true})
	if !strings.Contains(trial.ViewJson, "Guest") || !strings.Contains(trial.ViewJson, "test") {
		t.Fatal("missing trial", trial)
	}
	post := run(f.ada, &req{Operation: "publish", DraftId: d.DraftId}).Message
	id := post.Id
	if post.CreationRevision != 1 || f.load(id).CreationRevision != 1 {
		t.Fatal("missing attachment")
	}
	run(f.ada, &req{Operation: "publish", DraftId: d.DraftId}, connect.CodeNotFound)
	run(f.cat, &req{Operation: "view", MessageId: id}, connect.CodeNotFound)
	live := run(f.bea, &req{Operation: "view", MessageId: id})
	if !strings.Contains(live.ViewJson, "Empty") {
		t.Fatal("trial leaked", live)
	}
	change := run(f.bea, &req{Operation: "generate", MessageId: id, Prompt: "add clear"})
	run(f.ada, &req{Operation: "play", MessageId: id, Revision: 1, Control: "add", Input: "private move"})
	run(f.bea, &req{Operation: "play", MessageId: id, Revision: 1, Control: "add", Input: "stale"}, connect.CodeAborted)
	competing := run(f.ada, &req{Operation: "generate", MessageId: id, Prompt: "add clear"})
	run(f.bea, &req{Operation: "publish", MessageId: id, DraftId: change.DraftId})
	run(f.ada, &req{Operation: "publish", MessageId: id, DraftId: competing.DraftId}, connect.CodeAborted)
	live = run(f.ada, &req{Operation: "view", MessageId: id})
	if live.Revision != 3 || live.Version != 2 || live.Editor != "bea" || !strings.Contains(live.ViewJson, "private move") || !strings.Contains(live.ViewJson, "Clear") {
		t.Fatal("lost move or edit", live)
	}
	older := run(f.ada, &req{Operation: "previous", MessageId: id})
	if strings.Contains(older.ViewJson, "Clear") || !strings.Contains(older.ViewJson, "private move") {
		t.Fatal("bad restore", older)
	}
	run(f.ada, &req{Operation: "publish", MessageId: id, DraftId: older.DraftId})
	if err := f.removePerson(f.ada, f.bea); err != nil {
		t.Fatal(err)
	}
	run(f.bea, &req{Operation: "play", MessageId: id, Revision: 4, Control: "add", Input: "not allowed"}, connect.CodeNotFound)
	if err := f.remove(f.ada, id); err != nil {
		t.Fatal(err)
	}
	run(f.ada, &req{Operation: "view", MessageId: id}, connect.CodeNotFound)
	var count int
	if err := f.pool.QueryRow(f.ada, "SELECT count(*) FROM creation_versions WHERE message_id=$1", id).Scan(&count); err != nil || count != 0 {
		t.Fatalf("versions after delete: %d %v", count, err)
	}
	if calls.Load() != 4 {
		t.Fatal("unexpected model call", calls.Load())
	}
}
