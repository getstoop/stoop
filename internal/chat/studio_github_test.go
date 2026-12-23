package chat

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/kv"
)

type githubTestTransport func(*http.Request) (*http.Response, error)

func (f githubTestTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestStudioGitHubReader(t *testing.T) {
	var hits atomic.Int32
	reader := &githubReader{transport: githubTestTransport(func(req *http.Request) (*http.Response, error) {
		hits.Add(1)
		if req.Method != "GET" || req.URL.Scheme != "https" || req.URL.Host != "api.github.com" || req.URL.Path != "/search/issues" ||
			req.URL.Query().Get("q") != "repo:demo/project is:issue is:open" || req.Header.Get("Authorization") != "" || req.Header.Get("Cookie") != "" {
			t.Error("unexpected GitHub request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"items":[
   {"number":42,"repository_url":"https://api.github.com/repos/Demo/Project","state":"open","title":"<tag>","user":{"login":"ada"},"labels":[{"name":"demo"}],"body":"` + strings.Repeat("x", 2000) + `"},
   {"number":43,"repository_url":"https://api.github.com/repos/demo/project","state":"open","pull_request":{}},
   {"number":44,"repository_url":"https://api.github.com/repos/demo/project","state":"closed"},
   {"number":45,"repository_url":"https://api.github.com/repos/other/project","state":"open"}
  ]}`))}, nil
	})}
	for _, repo := range []string{"", "owner", "https://github.com/a/b", "a/..", "a/b/c", "@x/y", "a/b?x", "a/b is:pr", "a/b%20", "a/b\n"} {
		if _, err := reader.issues(t.Context(), repo); err == nil {
			t.Errorf("invalid name accepted %q", repo)
		}
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			feed, err := reader.issues(t.Context(), "demo/project")
			if err != nil || len(feed.Issues) != 1 || feed.FetchedAt == 0 {
				t.Error("bad feed", err)
				return
			}
			issue := feed.Issues[0]
			if issue.Number != 42 || issue.Author != "ada" || issue.Title != "<tag>" || len(issue.Labels) != 1 || len([]rune(issue.Excerpt)) != 1201 {
				t.Error("bad issue")
			}
		})
	}
	wg.Wait()
	if hits.Load() != 1 {
		t.Fatal("expected one shared GitHub request", hits.Load())
	}
}

func TestStudioGitHubRedirect(t *testing.T) {
	hits := 0
	reader := &githubReader{transport: githubTestTransport(func(*http.Request) (*http.Response, error) {
		hits++
		return &http.Response{StatusCode: 301, Header: http.Header{"Location": []string{"https://example.org"}}, Body: http.NoBody}, nil
	})}
	for range 2 {
		if _, err := reader.issues(t.Context(), "a/b"); err == nil {
			t.Fatal("redirect accepted")
		}
	}
	if hits != 1 {
		t.Fatal("followed redirect or did not cache failure")
	}
}

func TestStudioGitHubChannel(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.svc.EnableCreations(kv.NewMemory(nil), "http://localhost:8888", "test", "", nil)
	fixture.svc.maker.github.transport = githubTestTransport(func(req *http.Request) (*http.Response, error) {
		if strings.Contains(req.URL.Query().Get("q"), "repo:missing/repo") {
			return &http.Response{StatusCode: 422, Body: http.NoBody}, nil
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"items":[]}`))}, nil
	})
	type req = chatv1.StudioRequest
	send := func(actor context.Context, input *req) (*connect.Response[chatv1.StudioResponse], error) {
		input.SpaceId = fixture.spaceID
		return fixture.svc.Studio(actor, connect.NewRequest(input))
	}
	run := func(input *req) *chatv1.StudioResponse {
		t.Helper()
		res, err := send(fixture.ada, input)
		if err != nil {
			t.Fatalf("%s: %v", input.Operation, err)
		}
		return res.Msg
	}
	publish := func(app string) studioWindow {
		draft := run(&req{Operation: "import", Input: app})
		live := run(&req{Operation: "publish", DraftId: draft.DraftId})
		var desk studioDesk
		if err := json.Unmarshal([]byte(live.DesktopJson), &desk); err != nil {
			t.Fatal(err)
		}
		return desk.Windows[len(desk.Windows)-1]
	}
	other := publish(markApp)
	window := publish(strings.Replace(markApp, "=== RULES ===", "=== CAPABILITIES ===\n[\"three\",\"github\"]\n=== RULES ===", 1) + "\nconsole.log(THREE.REVISION,stoop.github)")
	read := &req{Operation: "githubIssues", AppId: window.ID, Input: "owner/name"}
	set := &req{Operation: "githubRepo", AppId: window.ID, Revision: window.Revision, Input: "Owner/Name"}
	for _, r := range []*req{read, {Operation: "githubRepo", AppId: other.ID, Revision: other.Revision, Input: "owner/name"}, {Operation: "githubRepo", AppId: window.ID, Revision: window.Revision, Input: "foo/bar?x"}} {
		if _, err := send(fixture.ada, r); err == nil {
			t.Fatal("missing capability, disconnected or invalid name was accepted")
		}
	}
	run(set)
	if _, err := send(fixture.ada, set); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal("stale update accepted")
	}
	if _, err := send(fixture.bea, &req{Operation: "githubIssues", AppId: window.ID, Input: "other/name"}); err == nil {
		t.Fatal("unconfigured repository accepted")
	}
	if _, err := send(fixture.ada, &req{Operation: "githubRepo", AppId: window.ID, Revision: window.Revision + 1, Input: "missing/repo"}); err == nil {
		t.Fatal("unavailable repository replaced a working feed")
	}
	res, err := send(fixture.bea, read)
	if err != nil || !strings.Contains(res.Msg.DesktopJson, `"repo":"owner/name"`) {
		t.Fatal("member could not read the channel feed", err)
	}
	run(&req{Operation: "githubRepo", AppId: window.ID, Revision: window.Revision + 1})
	if _, err := send(fixture.bea, read); err == nil {
		t.Fatal("disconnected feed exposed")
	}
}
