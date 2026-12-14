// Package mcptools is the set of MCP tools over a Stoop server's Connect
// API. It holds no state and reads no environment: the caller builds the
// Clients and the server. See docs/architecture/mcp.md.
package mcptools

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"

	"connectrpc.com/connect"

	"github.com/getstoop/stoop/gen/stoop/auth/v1/authv1connect"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

// Clients are the Connect clients the tools call, and the file
// downloader and uploader, all acting as one token.
type Clients struct {
	Auth  authv1connect.AuthServiceClient
	Chat  chatv1connect.ChatServiceClient
	Files Files
}

// Files fetches and uploads files over plain HTTP (GET /files/{id},
// POST /files/upload), with the same base URL and token as the Connect
// clients. The token is held in a closure, so printing a Files value
// shows no token.
type Files struct {
	get    func(ctx context.Context, path string) (*http.Response, error)
	upload func(ctx context.Context, path, contentType string, body io.Reader) (*http.Response, error)
}

// Get sends GET baseURL+path with the bearer token. The caller closes
// the body.
func (files Files) Get(ctx context.Context, path string) (*http.Response, error) {
	if files.get == nil {
		return nil, errors.New("no file client")
	}
	return files.get(ctx, path)
}

// Upload sends POST baseURL+path with body and the bearer token, through
// the HTTP client without its overall timeout: an upload can outlast it,
// so the caller's context sets the deadline. The caller closes the body.
func (files Files) Upload(ctx context.Context, path, contentType string, body io.Reader) (*http.Response, error) {
	if files.upload == nil {
		return nil, errors.New("no file client")
	}
	return files.upload(ctx, path, contentType, body)
}

// NewClients builds Clients for the server at baseURL that send token as
// a bearer token on every call.
func NewClients(baseURL string, httpClient connect.HTTPClient, token string) Clients {
	baseURL = strings.TrimRight(baseURL, "/")
	withToken := connect.WithInterceptors(bearer(token))
	send := func(client connect.HTTPClient, req *http.Request) (*http.Response, error) {
		req.Header.Set("Authorization", "Bearer "+token)
		return client.Do(req)
	}
	uploadClient := httpClient
	if plain, ok := httpClient.(*http.Client); ok {
		untimed := *plain
		untimed.Timeout = 0
		uploadClient = &untimed
	}
	return Clients{
		Auth: authv1connect.NewAuthServiceClient(httpClient, baseURL, withToken),
		Chat: chatv1connect.NewChatServiceClient(httpClient, baseURL, withToken),
		Files: Files{
			get: func(ctx context.Context, path string) (*http.Response, error) {
				req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+path, nil)
				if err != nil {
					return nil, err
				}
				return send(httpClient, req)
			},
			upload: func(ctx context.Context, path, contentType string, body io.Reader) (*http.Response, error) {
				req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+path, body)
				if err != nil {
					return nil, err
				}
				req.Header.Set("Content-Type", contentType)
				return send(uploadClient, req)
			},
		},
	}
}

// bearer sets the Authorization header on every outgoing call.
type bearer string

func (token bearer) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		req.Header().Set("Authorization", "Bearer "+string(token))
		return next(ctx, req)
	}
}

func (token bearer) WrapStreamingClient(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return func(ctx context.Context, spec connect.Spec) connect.StreamingClientConn {
		conn := next(ctx, spec)
		conn.RequestHeader().Set("Authorization", "Bearer "+string(token))
		return conn
	}
}

func (token bearer) WrapStreamingHandler(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return next
}
