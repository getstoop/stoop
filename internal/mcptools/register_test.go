package mcptools

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/gen/stoop/auth/v1/authv1connect"
)

func TestReadToolsAreRegistered(t *testing.T) {
	tools := startHarness(t, fakes{}, Options{})
	var names []string
	for _, tool := range tools.list(t) {
		names = append(names, tool.Name)
	}
	for _, want := range []string{"whoami", "list_spaces", "list_channels", "view_attachment"} {
		if !slices.Contains(names, want) {
			t.Errorf("%s is not registered; got %v", want, names)
		}
	}
}

// With Options.Write off, only read-only tools are registered.
func TestWriteToolsOffByDefault(t *testing.T) {
	tools := startHarness(t, fakes{}, Options{})
	for _, tool := range tools.list(t) {
		if tool.Annotations == nil || !tool.Annotations.ReadOnlyHint {
			t.Errorf("%s is registered without Options.Write but is not marked read-only", tool.Name)
		}
	}
}

func TestBearerTokenIsSent(t *testing.T) {
	tools := startHarness(t, fakes{Auth: meAuth{me: &authv1.GetMeResponse{User: &authv1.User{Id: "u1", Username: "casey"}}}}, Options{})
	tools.call(t, "whoami", nil)
	if got := tools.lastAuthorization(); got != "Bearer "+testToken {
		t.Errorf("Authorization = %q", got)
	}
}

type refusingAuth struct {
	authv1connect.UnimplementedAuthServiceHandler
	err *connect.Error
}

func (fake refusingAuth) GetMe(context.Context, *connect.Request[authv1.GetMeRequest]) (*connect.Response[authv1.GetMeResponse], error) {
	return nil, fake.err
}

func TestAPIErrorsBecomeToolErrors(t *testing.T) {
	cases := []struct {
		err  *connect.Error
		want string
	}{
		{
			connect.NewError(connect.CodePermissionDenied, errors.New("this token isn't allowed to read messages")),
			"Permission denied: this token isn't allowed to read messages.",
		},
		{
			connect.NewError(connect.CodeUnauthenticated, errors.New("authentication required")),
			"The Stoop server did not accept the token: it is wrong, expired or revoked, or the server no longer accepts it.",
		},
		{
			connect.NewError(connect.CodeDeadlineExceeded, errors.New("too slow")),
			"The call to the Stoop server was cancelled or timed out.",
		},
		{
			connect.NewError(connect.CodeInvalidArgument, errors.New("the name is too long.")),
			"The Stoop server refused the call: the name is too long.",
		},
	}
	for _, tc := range cases {
		tools := startHarness(t, fakes{Auth: refusingAuth{err: tc.err}}, Options{})
		got := tools.call(t, "whoami", nil)
		if !got.IsError || got.Text != tc.want {
			t.Errorf("%v: got %+v, want error %q", tc.err.Code(), got, tc.want)
		}
	}
}

func TestUnreachableServer(t *testing.T) {
	gone := httptest.NewServer(http.NotFoundHandler())
	gone.Close()
	_, err := NewClients(gone.URL, gone.Client(), testToken).Auth.GetMe(context.Background(), connect.NewRequest(&authv1.GetMeRequest{}))
	if got := describeAPIError(err); !strings.HasPrefix(got, "The Stoop server is unavailable: ") {
		t.Errorf("got %q", got)
	}
}

// An Unimplemented fake answers as a URL that is not a Stoop server would.
func TestUnimplementedCall(t *testing.T) {
	tools := startHarness(t, fakes{}, Options{})
	got := tools.call(t, "whoami", nil)
	if !got.IsError || got.Text != "The server does not support this call: it may be an older Stoop, or the URL may not be a Stoop server's." {
		t.Errorf("got %+v", got)
	}
}
