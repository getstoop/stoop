package auth

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"connectrpc.com/connect"

	"github.com/getstoop/stoop/internal/authctx"
)

// NewInterceptor authenticates every non-public Connect call, runs the
// credential gate from Options.Procedures, and deposits the caller's
// identity into the context for handlers to read via authctx.
func (s *Service) NewInterceptor() connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			procedure := req.Spec().Procedure
			rule, known := s.rule(procedure)
			token, fromCookie := sessionToken(req.Header())
			identity, extends, err := s.verifyToken(ctx, token)
			if err != nil && !errors.Is(err, authctx.ErrNoSession) {
				// The check failed, so who is calling is unknown: neither
				// signed out nor anonymous. A caller that hung up is not news.
				if ctx.Err() == nil {
					slog.Error("verify credential", "procedure", procedure, "err", err)
				}
				return nil, connect.NewError(connect.CodeUnavailable,
					errors.New("the server can't check your sign-in right now; try again in a moment"))
			}
			// signedIn runs the call as identity, and on success renews an
			// app's session cookie (cookie_renewal.go).
			signedIn := func() (connect.AnyResponse, error) {
				resp, err := next(authctx.WithIdentity(ctx, identity), req)
				if err == nil && extends && fromCookie {
					s.renewCookie(ctx, resp.Header(), identity.SessionID, token)
				}
				return resp, err
			}
			if rule.Public {
				// Public procedures don't require a session, but they may
				// behave differently with one (e.g. an admin creating an
				// account under a closed registration policy).
				if err != nil {
					return next(ctx, req)
				}
				return signedIn()
			}
			if err != nil {
				return nil, connect.NewError(connect.CodeUnauthenticated,
					errors.New("authentication required"))
			}
			if !known {
				return nil, connect.NewError(connect.CodePermissionDenied,
					errors.New("this procedure has no access rule"))
			}
			if identity.Held && !rule.WhileHeld {
				return nil, errEmailRequired()
			}
			if !rule.CoveredBy(identity.Credential) {
				return nil, connect.NewError(connect.CodePermissionDenied, authctx.Uncovered(rule.AnyOf[0]))
			}
			if rule.Recent {
				if err := s.requireRecentSignIn(ctx, identity.SessionID, "make this change"); err != nil {
					return nil, err
				}
			}
			return signedIn()
		}
	}
}

// rule looks a procedure up in Options.Procedures. A procedure missing from
// the table, or no table at all, has no rule and is refused.
func (s *Service) rule(procedure string) (authctx.Rule, bool) {
	rule, ok := s.opts.Procedures[procedure]
	return rule, ok
}

// TokenFromHeader extracts a session token from an Authorization: Bearer
// header or the session cookie, in that order.
func TokenFromHeader(h http.Header) string {
	token, _ := sessionToken(h)
	return token
}

// sessionToken is TokenFromHeader, also saying whether the token came from
// the cookie.
func sessionToken(header http.Header) (token string, fromCookie bool) {
	if bearer := header.Get("Authorization"); strings.HasPrefix(bearer, "Bearer ") {
		return strings.TrimPrefix(bearer, "Bearer "), false
	}
	// Reuse net/http's cookie parsing.
	req := http.Request{Header: header}
	if c, err := req.Cookie(SessionCookieName); err == nil {
		return c.Value, true
	}
	return "", false
}
