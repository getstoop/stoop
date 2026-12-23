package chat

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"github.com/getstoop/stoop/internal/kv"
	"github.com/getstoop/stoop/internal/ratelimit"
)

//go:embed creation_prompt.txt
var creationPrompt string

type creationMaker struct {
	github               *githubReader
	endpoint, model, key string
	drafts               kv.Store[creationDraft]
	throttle             Throttle
	proposals            kv.Store[studioDraft]
	rooms                kv.Store[map[string]int64]
	cursors              Throttle
	building, running    chan struct{}
	openAIKey            func() string
	openAIBuilding       chan struct{}
	hosted               bool
}

const openAIModel = "gpt-6.2-sol"

// EnableCreationOpenAI enables a second, opt-in generation path. The status
// endpoint gets only the model name and whether a key has been supplied.
func (s *Service) EnableCreationOpenAI(key, file string) func() (string, bool) {
	key = strings.TrimSpace(key)
	if s.maker == nil || (key == "" && file == "") {
		return nil
	}
	maker := s.maker
	maker.openAIBuilding = make(chan struct{}, 1)
	maker.openAIKey = func() string {
		if key != "" {
			return key
		}
		contents, err := os.ReadFile(file)
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(contents))
	}
	return func() (string, bool) {
		return openAIModel, maker.openAIKey() != ""
	}
}

// Never change the shared maker's credentials or fall back to a different
// provider. Draft storage, rate limits and the sandbox are common to both.
func (m *creationMaker) provider(name string) (*creationMaker, error) {
	if name == "" {
		return m, nil
	}
	if name != "openai" || m.openAIKey == nil {
		return nil, creationInvalid("this provider isn't enabled on this server")
	}
	next := *m
	next.key = m.openAIKey()
	if next.key == "" {
		return nil, creationInvalid("connect an OpenAI API key on the server first")
	}
	next.hosted, next.building = true, m.openAIBuilding
	next.endpoint, next.model = "https://api.openai.com/v1/chat/completions", openAIModel
	return &next, nil
}

// EnableCreations opts a server into the prototype. The endpoint is
// operator-configured, never supplied by the guest or the requesting user.
func (s *Service) EnableCreations(stores kv.Backend, endpoint, model, key string, throttle Throttle) string {
	endpointURL, err := url.Parse(endpoint)
	if err != nil || endpointURL.Host == "" || endpointURL.User != nil {
		return ""
	}
	host := endpointURL.Hostname()
	loopback := host == "127.0.0.1" || host == "localhost" || host == "::1"
	if endpointURL.Scheme != "https" && (endpointURL.Scheme != "http" || !loopback) {
		return ""
	}
	s.maker = &creationMaker{github: &githubReader{}, endpoint: endpoint, model: model, key: key, throttle: throttle,
		rooms:     kv.Open[map[string]int64](stores, "studio_rooms", 1024),
		proposals: kv.Open[studioDraft](stores, "studio_previews", 128), cursors: ratelimit.New(stores, "studio_cursors", 480, 12),
		drafts: kv.Open[creationDraft](stores, "creation_drafts", 128), building: make(chan struct{}, 1), running: make(chan struct{}, 4)}
	if model == "default_model" {
		if loopback {
			return "local model"
		}
		return host
	}
	return model + " · " + host
}

func (m *creationMaker) run(ctx context.Context, source string, in creationInput) (creationResult, error) {
	select {
	case m.running <- struct{}{}:
		defer func() { <-m.running }()
	case <-ctx.Done():
		return creationResult{}, ctx.Err()
	}
	if isApp(source) {
		return runApp(ctx, source, in)
	}
	return runProgram(ctx, source, in)
}

type creationChatLine struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

func (m *creationMaker) complete(ctx context.Context, lines []creationChatLine) (string, error) {
	return m.requestProgram(ctx, lines, false)
}

func (m *creationMaker) requestProgram(ctx context.Context, lines []creationChatLine, app bool) (string, error) {
	payload := map[string]any{"model": m.model, "messages": lines}
	if m.hosted {
		payload["max_completion_tokens"] = 6000
		payload["reasoning_effort"] = "low"
		payload["store"] = false
	} else {
		payload["max_tokens"] = 2000
		payload["temperature"] = 0.45
	}
	limit := 20000
	if app {
		limit = maxAppSource
		if m.hosted {
			payload["max_completion_tokens"] = 15500
		} else {
			payload["max_tokens"] = 10000
		}
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, m.endpoint, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	if m.key != "" {
		req.Header.Set("Authorization", "Bearer "+m.key)
	}
	timeout := 150 * time.Second
	if app && !m.hosted {
		timeout = 210 * time.Second
	}
	client := http.Client{Timeout: timeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return "", errors.New("the creation model is offline or took too long")
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		if m.hosted {
			switch resp.StatusCode {
			case http.StatusUnauthorized, http.StatusForbidden:
				return "", errors.New("OpenAI declined access. Check your API key and model permissions")
			case http.StatusTooManyRequests:
				return "", errors.New("OpenAI reached a limit. Check billing and rate limits or try again later")
			default:
				return "", fmt.Errorf("OpenAI returned HTTP %d. Retry or switch models", resp.StatusCode)
			}
		}
		return "", fmt.Errorf("the creation model returned HTTP %d", resp.StatusCode)
	}
	var answer struct {
		Choices []struct{ Message creationChatLine }
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 256<<10)).Decode(&answer); err != nil || len(answer.Choices) == 0 {
		return "", errors.New("no answer from the creation model")
	}
	code := strings.TrimSpace(answer.Choices[0].Message.Content)
	if _, part, ok := strings.Cut(code, "</think>"); ok {
		code = strings.TrimSpace(part)
	}
	if _, part, ok := strings.Cut(code, "```"); ok && strings.HasPrefix(code, "```") {
		_, part, _ = strings.Cut(part, "\n")
		code, _, _ = strings.Cut(part, "```")
	}
	if len(code) > limit || code == "" {
		return "", errors.New("the model did not return a usable program")
	}
	return strings.TrimSpace(code), nil
}

func (m *creationMaker) generate(ctx context.Context, userID, prompt, base string, state json.RawMessage) (string, string, error) {
	return m.generateProgram(ctx, userID, prompt, base, state, false)
}

func (m *creationMaker) generateProgram(ctx context.Context, userID, prompt, base string, state json.RawMessage, app bool) (string, string, error) {
	if m.throttle != nil {
		if ok, err := m.throttle.Allow(ctx, userID); err != nil || !ok {
			return "", "", connect.NewError(connect.CodeResourceExhausted, errors.New("give it a minute before making more drafts"))
		}
	}
	select {
	case m.building <- struct{}{}:
		defer func() { <-m.building }()
	default:
		return "", "", connect.NewError(connect.CodeResourceExhausted, errors.New("another draft is being made. Try again in a moment"))
	}
	lines := []creationChatLine{{"system", creationPrompt}}
	if app {
		lines[0].Content = appInstructions
	}
	if base != "" {
		lines = append(lines, creationChatLine{"assistant", base})
		prompt = "Revise the previous program. Preserve the state structure. Return the complete program. Requested change: " + prompt
	}
	lines = append(lines, creationChatLine{"user", prompt})
	for attempt := 0; ; attempt++ {
		code, err := m.requestProgram(ctx, lines, app)
		if err != nil {
			return "", "", connect.NewError(connect.CodeUnavailable, err)
		}
		if app {
			code = strings.ReplaceAll(code, "\r\n", "\n")
			title, problem := m.probeApp(ctx, code, state)
			if problem == "" {
				problem = browserContract(code)
			}
			if problem == "" {
				problem = checkIntent(prompt, code)
			}
			if problem == "" && isApp(base) {
				problem = m.regression(ctx, base, code)
			}
			if problem == "" {
				return code, title, nil
			}
			if attempt == 1 {
				return "", "", connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("%s. Try a different description or model", problem))
			}
			lines = append(lines, creationChatLine{"assistant", code}, creationChatLine{"user", problem + ". Fix the application. Return all required sections again."})
			continue
		}
		title, _, _ := strings.Cut(code, "\n")
		if !strings.HasPrefix(title, "//") {
			title = "Shared creation"
		}
		title = strings.TrimSpace(strings.TrimPrefix(title, "//"))
		if _, err = pollLine(title, "title", 72); err != nil || title == "" || strings.ContainsAny(title, "<>@[]*/`#") {
			title = "Shared creation"
		}
		problem := m.probe(ctx, code, state)
		if problem == "" {
			return code, title, nil
		}
		if attempt == 1 {
			return "", "", connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("Stoop tested two drafts. %s. Try again or switch models", problem))
		}
		lines = append(lines, creationChatLine{"assistant", code}, creationChatLine{"user", problem + ". Fix this problem. Return the complete program with all three functions. Use only the provided helpers and a flat array of controls. For checkboxes, act must match the exact checkbox ID and store value === \"true\" as a boolean."})
	}
}

// Test synthetic moves on disposable copies. Never send guest errors, source
// derived from shared state, or details of real moves to a provider.
func (m *creationMaker) probe(ctx context.Context, code string, state json.RawMessage) string {
	if isApp(code) {
		return "Use standard controls for this activity"
	}
	result, err := m.run(ctx, code, creationInput{Who: "Alex"})
	if err != nil {
		return previewFailure("The initial view failed", err)
	}
	if len(state) > 0 {
		result, err = m.run(ctx, code, creationInput{Who: "Alex", State: state})
		if err != nil {
			return "The new rules could not open the existing data"
		}
	}
	for turn, who := range []string{"Alex", "Sam"} {
		if turn > 0 {
			result, err = m.run(ctx, code, creationInput{Who: who, State: result.State})
			if err != nil {
				return "A second player could not open the preview"
			}
		}
		over := slices.ContainsFunc(result.View, func(c creationControl) bool { return c.Type == "goal" && c.Count >= c.Max })
		for _, control := range result.View {
			if control.ID == "" || (over && control.Type != "restart") {
				continue
			}
			value := []string{"1", "2"}[turn]
			if control.Type == "grid" {
				if turn == 0 || len(control.Cells) == 1 {
					value = "0"
				} else {
					value = "1"
				}
			}
			before := result.View
			result, err = m.run(ctx, code, creationInput{Who: who, State: result.State, ID: control.ID, Value: value})
			if err != nil {
				return previewFailure("A test move failed", err)
			}
			if control.Type == "input" && turn == 0 {
				for _, box := range result.View {
					if box.Type != "checkbox" || slices.ContainsFunc(before, func(p creationControl) bool { return p.ID == box.ID }) {
						continue
					}
					if failure := m.probeCheckbox(ctx, code, result.State, who, box); failure != "" {
						return failure
					}
					break
				}
			}
			break
		}
	}
	return ""
}

func previewFailure(stage string, err error) string {
	var issue creationIssue
	if errors.As(err, &issue) {
		return stage + " because " + issue.Error()
	}
	return stage
}

// A form may work until the first real entry is checked. Exercise both
// directions when the item remains visible, without changing the next probe.
func (m *creationMaker) probeCheckbox(ctx context.Context, code string, state json.RawMessage, who string, box creationControl) string {
	for range 2 {
		next, err := m.run(ctx, code, creationInput{State: state, Who: who, ID: box.ID})
		if err != nil {
			return previewFailure("A new checkbox could not be toggled", err)
		}
		i := slices.IndexFunc(next.View, func(c creationControl) bool { return c.Type == "checkbox" && c.ID == box.ID })
		if i < 0 {
			return ""
		}
		if next.View[i].Active == box.Active && bytes.Equal(state, next.State) {
			return "A new checkbox did not change when clicked"
		}
		box, state = next.View[i], next.State
	}
	return ""
}
