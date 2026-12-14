package mcptools

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/getstoop/stoop/gen/stoop/auth/v1/authv1connect"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

// testToken is the token every harness sends.
const testToken = "stp_pat_test"

// fakes are the Connect services a test stands up. A nil one answers
// every call with Unimplemented. A fake embeds the generated
// Unimplemented…Handler and overrides only the methods its test needs.
type fakes struct {
	Auth authv1connect.AuthServiceHandler
	Chat chatv1connect.ChatServiceHandler
	// Files, when set, serves GET /files/{id} and POST /files/upload on
	// the same server.
	Files http.Handler
}

// harness is an MCP client connected to the tools, which call the fakes
// over HTTP.
type harness struct {
	session *mcp.ClientSession

	mu            sync.Mutex
	authorization string
}

// toolCall is what a tool answered.
type toolCall struct {
	Text    string
	IsError bool
	Images  []*mcp.ImageContent
}

// startHarness serves services on an httptest server, builds Clients
// against it and connects an MCP client to a server holding the tools.
func startHarness(t *testing.T, services fakes, opts Options) *harness {
	t.Helper()
	if services.Auth == nil {
		services.Auth = authv1connect.UnimplementedAuthServiceHandler{}
	}
	if services.Chat == nil {
		services.Chat = chatv1connect.UnimplementedChatServiceHandler{}
	}
	rig := &harness{}
	mux := http.NewServeMux()
	mux.Handle(authv1connect.NewAuthServiceHandler(services.Auth))
	mux.Handle(chatv1connect.NewChatServiceHandler(services.Chat))
	if services.Files != nil {
		mux.Handle("GET /files/{id}", services.Files)
		mux.Handle("POST /files/upload", services.Files)
	}
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rig.mu.Lock()
		rig.authorization = r.Header.Get("Authorization")
		rig.mu.Unlock()
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(api.Close)

	server := mcp.NewServer(&mcp.Implementation{Name: "stoop-mcp", Version: "test"}, nil)
	Register(server, NewClients(api.URL, api.Client(), testToken), opts)

	ctx := context.Background()
	serverTransport, clientTransport := mcp.NewInMemoryTransports()
	serverSession, err := server.Connect(ctx, serverTransport, nil)
	if err != nil {
		t.Fatalf("server connect: %v", err)
	}
	t.Cleanup(func() { _ = serverSession.Close() })
	client := mcp.NewClient(&mcp.Implementation{Name: "test-client", Version: "test"}, nil)
	rig.session, err = client.Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatalf("client connect: %v", err)
	}
	t.Cleanup(func() { _ = rig.session.Close() })
	return rig
}

// call calls a tool by name and returns its text, every text part joined
// with newlines, and its images. A protocol error (an unknown tool, input the schema
// refuses) fails the test.
func (h *harness) call(t *testing.T, name string, args map[string]any) toolCall {
	t.Helper()
	result, err := h.session.CallTool(context.Background(), &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatalf("call %s: %v", name, err)
	}
	texts := make([]string, 0, len(result.Content))
	var images []*mcp.ImageContent
	for _, content := range result.Content {
		switch part := content.(type) {
		case *mcp.TextContent:
			texts = append(texts, part.Text)
		case *mcp.ImageContent:
			images = append(images, part)
		}
	}
	return toolCall{Text: strings.Join(texts, "\n"), IsError: result.IsError, Images: images}
}

// list lists the registered tools.
func (h *harness) list(t *testing.T) []*mcp.Tool {
	t.Helper()
	result, err := h.session.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatalf("list tools: %v", err)
	}
	return result.Tools
}

// lastAuthorization is the Authorization header of the latest API call.
func (h *harness) lastAuthorization() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.authorization
}

// wantText fails the test unless got is exactly want.
func wantText(t *testing.T, got toolCall, want string) {
	t.Helper()
	if got.IsError {
		t.Fatalf("tool failed: %s", got.Text)
	}
	if got.Text != want {
		t.Errorf("text:\n%s\nwant:\n%s", got.Text, want)
	}
}
