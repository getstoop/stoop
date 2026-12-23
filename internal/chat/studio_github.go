package chat

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Only the signed-in host UI can select the repository. An app has no
// fetch or URL primitive. The feed is public data, never part of a prompt.
var githubSlug = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$`)

func hasGitHub(window *studioWindow) bool {
	if window == nil || !isApp(window.Source) {
		return false
	}
	p, err := parseApp(window.Source)
	return err == nil && slices.Contains(p.client.Capabilities, "github")
}

type githubIssue struct {
	Number    int      `json:"number"`
	Title     string   `json:"title"`
	Author    string   `json:"author"`
	Labels    []string `json:"labels"`
	Comments  int      `json:"comments"`
	UpdatedAt string   `json:"updatedAt"`
	Excerpt   string   `json:"excerpt"`
}
type githubFeed struct {
	Repo      string        `json:"repo"`
	FetchedAt int64         `json:"fetchedAt"`
	Issues    []githubIssue `json:"issues"`
}
type githubResult struct {
	ready   chan struct{}
	expires time.Time
	feed    githubFeed
	err     error
}
type githubReader struct {
	mu        sync.Mutex
	cache     map[string]*githubResult
	requests  []time.Time
	transport http.RoundTripper
}

// Coalesce viewers, cache errors briefly, and share a bounded anonymous
// request budget across repositories on this server.
func (g *githubReader) issues(ctx context.Context, repo string) (githubFeed, error) {
	if !githubSlug.MatchString(repo) {
		return githubFeed{}, creationInvalid("Enter a public repository as owner/name")
	}
	now := time.Now()
	g.mu.Lock()
	if g.cache == nil {
		g.cache = make(map[string]*githubResult)
	}
	for k, r := range g.cache {
		if !r.expires.IsZero() && !now.Before(r.expires) {
			delete(g.cache, k)
		}
	}
	if cached := g.cache[repo]; cached != nil {
		g.mu.Unlock()
		select {
		case <-cached.ready:
			return cached.feed, cached.err
		case <-ctx.Done():
			return githubFeed{}, ctx.Err()
		}
	}
	for len(g.requests) > 0 && now.Sub(g.requests[0]) >= time.Hour {
		g.requests = g.requests[1:]
	}
	if n := len(g.requests); n >= 55 || (n >= 8 && now.Sub(g.requests[n-8]) < time.Minute) {
		g.mu.Unlock()
		return githubFeed{}, creationInvalid("GitHub refresh limit reached. Try again later")
	}
	g.requests = append(g.requests, now)
	result := &githubResult{ready: make(chan struct{})}
	g.cache[repo] = result
	g.mu.Unlock()

	// A tab closing should not cancel a pending refresh for other viewers.
	result.feed, result.err = g.fetch(context.WithoutCancel(ctx), repo)
	g.mu.Lock()
	result.expires = time.Now().Add(2 * time.Minute)
	if result.err != nil {
		result.expires = time.Now().Add(30 * time.Second)
	}
	close(result.ready)
	g.mu.Unlock()
	return result.feed, result.err
}

func (g *githubReader) fetch(ctx context.Context, repo string) (githubFeed, error) {
	client := http.Client{Transport: g.transport, Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	// The repository issues endpoint mixes pull requests with issues.
	// Filter before pagination so busy repositories still yield a useful inbox.
	query := url.QueryEscape("repo:" + repo + " is:issue is:open")
	endpoint := "https://api.github.com/search/issues?q=" + query + "&sort=updated&order=desc&per_page=20"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return githubFeed{}, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "Stoop-Studio")
	unavailable := creationInvalid("Could not load public issues from GitHub. Try again later")
	res, err := client.Do(req)
	if err != nil {
		return githubFeed{}, unavailable
	}
	defer func() { _ = res.Body.Close() }()
	switch res.StatusCode {
	case http.StatusOK:
	case http.StatusForbidden, http.StatusTooManyRequests:
		return githubFeed{}, creationInvalid("GitHub limited requests. Try again later")
	case http.StatusNotFound, http.StatusMovedPermanently, http.StatusUnprocessableEntity:
		return githubFeed{}, creationInvalid("Check the public repository name and issue access")
	default:
		return githubFeed{}, unavailable
	}
	var search struct {
		Items []struct {
			Repository  string `json:"repository_url"`
			State       string
			Number      int
			Title, Body string
			User        struct{ Login string }
			Labels      []struct{ Name string }
			Comments    int
			Updated     string    `json:"updated_at"`
			PR          *struct{} `json:"pull_request"`
		}
	}
	if err = json.NewDecoder(io.LimitReader(res.Body, 6<<20)).Decode(&search); err != nil || search.Items == nil {
		return githubFeed{}, unavailable
	}
	feed := githubFeed{Repo: repo, FetchedAt: time.Now().UnixMilli(), Issues: []githubIssue{}}
	clip := func(text string, limit int) string {
		runes := []rune(strings.TrimSpace(text))
		if len(runes) > limit {
			return string(runes[:limit]) + "…"
		}
		return string(runes)
	}
	for _, row := range search.Items {
		if row.PR != nil || row.Number <= 0 || row.State != "open" || !strings.EqualFold(row.Repository, "https://api.github.com/repos/"+repo) {
			continue
		}
		item := githubIssue{Number: row.Number, Title: clip(row.Title, 240), Author: clip(row.User.Login, 64), Labels: []string{}, Comments: row.Comments, UpdatedAt: row.Updated, Excerpt: clip(row.Body, 1200)}
		for _, l := range row.Labels[:min(8, len(row.Labels))] {
			item.Labels = append(item.Labels, clip(l.Name, 64))
		}
		feed.Issues = append(feed.Issues, item)
		if len(feed.Issues) == 20 {
			break
		}
	}
	return feed, nil
}
