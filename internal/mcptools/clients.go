// Package mcptools is the set of MCP tools over a Stoop server's Connect
// API. It holds no state and reads no environment: the caller builds the
// Clients and the server. See docs/architecture/mcp.md.
package mcptools

import (
	"context"
	"strings"

	"connectrpc.com/connect"

	"github.com/getstoop/stoop/gen/stoop/auth/v1/authv1connect"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

// Clients are the Connect clients the tools call, all acting as one token.
type Clients struct {
	Auth authv1connect.AuthServiceClient
	Chat chatv1connect.ChatServiceClient
}

// NewClients builds Clients for the server at baseURL that send token as
// a bearer token on every call.
func NewClients(baseURL string, httpClient connect.HTTPClient, token string) Clients {
	baseURL = strings.TrimRight(baseURL, "/")
	withToken := connect.WithInterceptors(bearer(token))
	return Clients{
		Auth: authv1connect.NewAuthServiceClient(httpClient, baseURL, withToken),
		Chat: chatv1connect.NewChatServiceClient(httpClient, baseURL, withToken),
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
