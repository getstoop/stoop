package chat

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/getstoop/stoop/internal/kv"
)

func TestCreationProviders(t *testing.T) {
	service := new(Service)
	keyFile := filepath.Join(t.TempDir(), "api-key")
	service.EnableCreations(kv.NewMemory(nil), "http://127.0.0.1:18129", "default_model", "local", nil)
	maker := service.maker
	if _, err := maker.provider("openai"); err == nil {
		t.Fatal("enabled without operator opt-in")
	}
	status := service.EnableCreationOpenAI("", keyFile)
	if name, ready := status(); ready || name != openAIModel {
		t.Fatal("expected setup")
	}
	if _, err := maker.provider("openai"); err == nil {
		t.Fatal("missing key")
	}
	if err := os.WriteFile(keyFile, []byte("test-token\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, ready := status(); !ready {
		t.Fatal("key wasn't picked up")
	}
	if _, err := maker.provider("https://other.invalid"); err == nil {
		t.Fatal("accepted an arbitrary provider")
	}
	cloud, err := maker.provider("openai")
	if err != nil || cloud.endpoint != "https://api.openai.com/v1/chat/completions" || cloud.building == maker.building {
		t.Fatal("hosted request setup", err)
	}
	if local, err := maker.provider(""); err != nil || local.key != "local" || local.hosted || local != maker {
		t.Fatal("changed the default provider")
	}
	var calls atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-token" {
			t.Error("wrong credentials")
		}
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		if json.Unmarshal(raw, &body) != nil || body["model"] != openAIModel || body["store"] != false || body["max_tokens"] != nil || body["max_completion_tokens"] == nil || body["temperature"] != nil || strings.Contains(string(raw), "secret-state") {
			t.Error("unexpected request")
		}
		switch calls.Add(1) {
		case 1:
			_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": creationChatLine{"assistant", "// Test score" + countProgram}}}})
		case 2:
			http.Redirect(w, r, "/redirect", http.StatusTemporaryRedirect)
		default:
			http.Error(w, "test-token", http.StatusUnauthorized)
		}
	}))
	defer api.Close()
	cloud.endpoint = api.URL
	ctx := context.Background()
	if _, title, err := cloud.generate(ctx, "user", "change the title", countProgram, json.RawMessage(`{"n":1,"note":"secret-state"}`)); err != nil || title != "Test score" {
		t.Fatal("preview", err)
	}
	if _, err := cloud.complete(ctx, nil); err == nil || calls.Load() != 2 {
		t.Fatal("followed redirect")
	}
	if _, err := cloud.complete(ctx, nil); err == nil || strings.Contains(err.Error(), "test-token") {
		t.Fatal("unsafe error")
	}
	if err := os.Remove(keyFile); err != nil {
		t.Fatal(err)
	}
	if _, err := maker.provider("openai"); err == nil {
		t.Fatal("key remained enabled")
	}
}

func TestCreationVisualControls(t *testing.T) {
	const source = `function init(){return {n:0}}
 function view(s,who){return [banner("arcade","⭐",who,"Go"),meter("Goal",s.n,5),card("take","🍐","Pick","One"),grid(2,["","+"],["","mint"])]}
 function act(s,who,id){if(id==="take")s.n++;return s}`
	v, err := runProgram(context.Background(), source, creationInput{Who: "A", ID: "take"})
	if err != nil || v.View[0].Theme != "arcade" || v.View[1].Count != 1 || v.View[2].Label != "Pick" || v.View[3].Tones[1] != "mint" {
		t.Fatal("visual controls", err)
	}
}

func TestCreationPreviewRepair(t *testing.T) {
	maker := &creationMaker{running: make(chan struct{}, 1)}
	ctx := context.Background()
	if problem := maker.probe(ctx, checkboxProgram, nil); problem != "" {
		t.Fatal(problem)
	}
	for _, replace := range []string{"else {}", "else s.todo[+id].done=true;"} {
		broken := strings.Replace(checkboxProgram, `else s.todo[+id].done=value==="true";`, replace, 1)
		if problem := maker.probe(ctx, broken, nil); !strings.Contains(problem, "checkbox") {
			t.Fatal("missed broken toggle", problem)
		}
	}
	if problem := maker.probe(ctx, `function init(){throw Error("private note")}`, nil); problem != "The initial view failed" {
		t.Fatal("exposed guest error", problem)
	}
	if problem := maker.probe(ctx, `function init(){return {}} function view(){return [checkbox("x","one",true),checkbox("x","two",true)]}`, nil); !strings.Contains(problem, "unique") {
		t.Fatal("missing specific repair advice", problem)
	}
}
