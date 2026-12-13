package mcptools

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// toolError is a failed call with a message the model reads.
func toolError(message string) *mcp.CallToolResult {
	return &mcp.CallToolResult{IsError: true, Content: []mcp.Content{&mcp.TextContent{Text: message}}}
}

// apiError turns an error from a Connect call into a tool error.
func apiError(err error) *mcp.CallToolResult {
	return toolError(describeAPIError(err))
}

func describeAPIError(err error) string {
	code := connect.CodeOf(err)
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) ||
		code == connect.CodeCanceled || code == connect.CodeDeadlineExceeded {
		return "The call to the Stoop server was cancelled or timed out."
	}
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) {
		return "The call to the Stoop server failed: " + err.Error()
	}
	said := connectErr.Message()
	switch connectErr.Code() {
	case connect.CodeUnauthenticated:
		return "The Stoop server did not accept the token: it is wrong, expired or revoked, or the server no longer accepts it."
	case connect.CodePermissionDenied:
		return "Permission denied: " + orDefault(said, "the token or its account lacks the permission for this") + "."
	case connect.CodeNotFound:
		return "Not found: " + orDefault(said, "check the id") + ". Ids come from the list tools."
	case connect.CodeInvalidArgument, connect.CodeFailedPrecondition, connect.CodeAlreadyExists, connect.CodeOutOfRange:
		return "The Stoop server refused the call: " + orDefault(said, "the input is not valid") + "."
	case connect.CodeResourceExhausted:
		return "The Stoop server is limiting calls: " + orDefault(said, "too many requests") + ". Try again later."
	case connect.CodeUnavailable:
		return "The Stoop server is unavailable: " + orDefault(said, "it could not be reached") + "."
	case connect.CodeUnimplemented:
		return "The server does not support this call: it may be an older Stoop, or the URL may not be a Stoop server's."
	}
	return "The call to the Stoop server failed (" + connectErr.Code().String() + "): " + orDefault(said, "no reason given") + "."
}

// orDefault is the server's message without a closing full stop, or
// fallback when it sent none.
func orDefault(value, fallback string) string {
	value = strings.TrimRight(strings.TrimSpace(value), ".")
	if value == "" {
		return fallback
	}
	return value
}
