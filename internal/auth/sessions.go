package auth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/rowid"
)

// Sessions: signing in and out, the opaque token behind the cookie, and
// the single place it is verified. Lockout policy lives in lockout.go.

const (
	SessionCookieName = "stoop_session"
	// defaultSessionLifetime applies without a SessionPolicy.
	defaultSessionLifetime = 30 * 24 * time.Hour
	// maxUserAgent bounds what is kept of a sign-in's User-Agent.
	maxUserAgent = 512
	// appSessionLifetime is how long a session the desktop app or the
	// mobile app signed in for lasts after its last recorded use. It is
	// not the admin's setting, which is about browsers.
	appSessionLifetime = 90 * 24 * time.Hour
)

// appUserAgents are what the desktop shell appends to its User-Agent and
// what the mobile app sends as its own. Either is self-declared, and that
// is fine: claiming one only keeps your own session longer.
var appUserAgents = []string{"Stoop-Desktop/", "Stoop-Mobile/"}

// signsInAnApp says whether a sign-in with this User-Agent gets a session
// that extends on use.
func signsInAnApp(userAgent string) bool {
	for _, app := range appUserAgents {
		if strings.Contains(userAgent, app) {
			return true
		}
	}
	return false
}

// SessionPolicy is auth's port for how long a sign-in lasts; backed by
// instance.
type SessionPolicy interface {
	SessionLifetime(ctx context.Context) (time.Duration, error)
}

// UseSessionPolicy wires the port.
func (s *Service) UseSessionPolicy(p SessionPolicy) { s.sessions = p }

func (s *Service) sessionLifetime(ctx context.Context) (time.Duration, error) {
	if s.sessions == nil {
		return defaultSessionLifetime, nil
	}
	return s.sessions.SessionLifetime(ctx)
}

func (s *Service) Login(ctx context.Context, req *connect.Request[authv1.LoginRequest]) (*connect.Response[authv1.LoginResponse], error) {
	// The guard is keyed on the handle normalized the way Register does,
	// so "Ada" and "ada" share one budget.
	handle := strings.ToLower(strings.TrimSpace(req.Msg.Username))
	wait, err := s.guard.check(ctx, handle)
	if err != nil {
		return nil, errGuardDown(err)
	}
	if wait > 0 {
		return nil, errLockedOut(wait)
	}

	// Looked up as normalized too: Register trims the handle, so a stray
	// space typed at sign-up made the account and then failed to sign in
	// to it.
	user, err := s.q.GetUserByUsername(ctx, handle)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("look up user: %w", err)
	}
	// Unknown user: still pay for a hash so the timing matches a wrong
	// password, and still count the failure so the lockout can't be used
	// to tell real handles from fake ones either.
	// A provider-created account with no password yet also gets the dummy
	// hash, so it can't be told apart from a wrong password either.
	// A bot never signs in, whatever its row holds: it takes the same
	// path as an unknown handle.
	hash := s.dummyHash
	person := err == nil && user.Kind != string(authctx.KindBot)
	if person && user.PasswordHash != nil {
		hash = *user.PasswordHash
	}
	match, cmpErr := s.checkPassword(ctx, req.Msg.Password, hash)
	if cmpErr != nil {
		return nil, hashFailure("verify password", cmpErr)
	}
	if !person || user.PasswordHash == nil || !match {
		if err := s.guard.failure(ctx, handle); err != nil {
			return nil, errGuardDown(err)
		}
		return nil, errInvalidCredentials()
	}
	if err := s.guard.success(ctx, handle); err != nil {
		return nil, errGuardDown(err)
	}
	// A deleted account has no password, so it never gets this far: it
	// reads as a wrong password, and says nothing about having existed.
	if user.DeactivatedAt != nil {
		return nil, connect.NewError(connect.CodePermissionDenied,
			errors.New("this account has been deactivated"))
	}
	// Checked after the password so a wrong password never learns whether
	// the handle exists; admins are always let through (break-glass).
	if err := s.passwordSignInAllowed(ctx, authctx.Role(user.Role)); err != nil {
		return nil, err
	}

	token, ttl, err := s.createSession(ctx, user.ID, req.Header().Get("User-Agent"))
	if err != nil {
		return nil, err
	}

	resp := connect.NewResponse(&authv1.LoginResponse{User: toProtoUser(user), Token: token})
	resp.Header().Add("Set-Cookie", s.sessionCookie(ctx, token, ttl).String())
	return resp, nil
}

func (s *Service) Logout(ctx context.Context, _ *connect.Request[authv1.LogoutRequest]) (*connect.Response[authv1.LogoutResponse], error) {
	id, ok := authctx.From(ctx)
	if !ok {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("not logged in"))
	}
	if id.SessionID != "" {
		rows, err := s.q.DeleteCredential(ctx, id.SessionID)
		if err != nil {
			return nil, fmt.Errorf("delete session: %w", err)
		}
		for _, r := range rows {
			s.announceRevoked(r.ID, r.HolderID)
		}
	}
	resp := connect.NewResponse(&authv1.LogoutResponse{})
	resp.Header().Add("Set-Cookie", s.sessionCookie(ctx, "", -time.Second).String())
	return resp, nil
}

// VerifyToken validates an opaque credential token. It is the single
// verification path shared by the Connect interceptor and the WebSocket
// upgrade handler.
func (s *Service) VerifyToken(ctx context.Context, token string) (authctx.Identity, error) {
	id, _, err := s.verifyToken(ctx, token)
	return id, err
}

// verifyToken is VerifyToken, also saying whether the credential is a
// session that extends on use, for the interceptor's cookie renewal.
func (s *Service) verifyToken(ctx context.Context, token string) (authctx.Identity, bool, error) {
	if token == "" {
		return authctx.Identity{}, false, refuseSession("missing token")
	}
	c, err := s.q.GetCredentialByTokenHash(ctx, hashToken(token))
	if errors.Is(err, pgx.ErrNoRows) {
		return authctx.Identity{}, false, refuseSession("invalid or expired session")
	}
	if err != nil {
		return authctx.Identity{}, false, fmt.Errorf("look up credential: %w", err)
	}
	// A bot token works in exactly one space. One without (its
	// membership ended, or its space was deleted) authenticates nothing
	// until the sweep revokes it.
	if c.Kind == string(authctx.CredentialBotToken) && len(c.BoundSpaces) != 1 {
		return authctx.Identity{}, false, refuseSession("this bot token names no space")
	}
	id := authctx.Identity{
		UserID: c.HolderID, Role: authctx.Role(c.HolderRole), Kind: authctx.IdentityKind(c.HolderKind),
		Credential: authctx.Credential{
			ID: c.ID, Kind: authctx.CredentialKind(c.Kind), Grants: toActions(c.Grants),
			Spaces: c.BoundSpaces,
		},
	}
	if id.Credential.Kind == authctx.CredentialSession {
		id.SessionID = c.ID
	}
	// Checked at every use, like the token setting, so confirming an
	// address lifts the hold without a new sign-in. Only someone who could
	// be held costs a settings read.
	if !c.HolderHasEmail {
		if id.Held, err = s.heldUnlessAddressed(ctx, id.Role, id.Kind); err != nil {
			return authctx.Identity{}, false, fmt.Errorf("email requirement: %w", err)
		}
	}
	// The server's personal-token setting is checked at every use, so
	// turning it down stops tokens that already exist.
	if id.Credential.Kind == authctx.CredentialPersonalToken {
		reason, err := s.tokenBlock(ctx, id.Role)
		if err != nil {
			return authctx.Identity{}, false, fmt.Errorf("personal token policy: %w", err)
		}
		if reason != "" {
			return authctx.Identity{}, false, refuseSession(reason)
		}
	}
	// At most once a minute, so a busy client doesn't make every read a write.
	// A session's use also stamps the person's last activity; a token's
	// doesn't, and an app's session expires appSessionLifetime from now
	// (TouchCredential). Not cancelled with the request: a browser dropping a request it no
	// longer needs would otherwise abort the write and log it.
	if c.LastUsedAt == nil || time.Since(*c.LastUsedAt) > time.Minute {
		if err := s.q.TouchCredential(context.WithoutCancel(ctx), dbgen.TouchCredentialParams{
			ID: c.ID, ExtendedUntil: time.Now().Add(appSessionLifetime),
		}); err != nil {
			slog.Default().Warn("record credential use", "err", err)
		}
	}
	return id, c.ExtendsOnUse, nil
}

// refuseSession is an answer about the caller, not a failed check.
func refuseSession(reason string) error {
	return fmt.Errorf("%s: %w", reason, authctx.ErrNoSession)
}

// toActions keeps nil as nil: a session's grant, which covers everything.
func toActions(grants []string) []authctx.Action {
	if grants == nil {
		return nil
	}
	out := make([]authctx.Action, len(grants))
	for i, g := range grants {
		out[i] = authctx.Action(g)
	}
	return out
}

// createSession mints a session, and returns its lifetime for the cookie.
// An app's session lasts appSessionLifetime and extends on use (VerifyToken);
// any other lasts the lifetime in force now, from sign-in.
func (s *Service) createSession(ctx context.Context, userID, userAgent string) (string, time.Duration, error) {
	return s.createSessionIn(ctx, s.q, userID, userAgent)
}

// createSessionIn is createSession inside a caller's transaction.
func (s *Service) createSessionIn(ctx context.Context, queries *dbgen.Queries, userID, userAgent string) (string, time.Duration, error) {
	extends := signsInAnApp(userAgent)
	ttl := appSessionLifetime
	if !extends {
		var err error
		if ttl, err = s.sessionLifetime(ctx); err != nil {
			return "", 0, err
		}
	}
	token, hash := newToken("")

	id := rowid.New()
	if len(userAgent) > maxUserAgent {
		userAgent = strings.ToValidUTF8(userAgent[:maxUserAgent], "")
	}
	_, err := queries.CreateSession(ctx, dbgen.CreateSessionParams{
		ID:           id,
		HolderID:     userID,
		TokenHash:    hash,
		ExpiresAt:    time.Now().Add(ttl),
		UserAgent:    userAgent,
		ExtendsOnUse: extends,
		// Used only for the first account's first session, and only while
		// that account is itself that new (reauth.go).
		FirstRecentUntil:  time.Now().Add(firstSessionRecent),
		FirstAccountAfter: time.Now().Add(-firstSessionRecent),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return "", 0, errors.New("only a person can have a session")
	}
	if err != nil {
		return "", 0, fmt.Errorf("create session: %w", err)
	}
	return token, ttl, nil
}

// sessionCookie is Secure when the deployment says so or when this
// particular request arrived over TLS (the embedded Tailscale listener),
// so a plain LAN listener and an HTTPS one can coexist.
func (s *Service) sessionCookie(ctx context.Context, token string, ttl time.Duration) *http.Cookie {
	return &http.Cookie{
		Name:     SessionCookieName,
		Value:    token,
		Path:     "/",
		MaxAge:   int(ttl.Seconds()),
		HttpOnly: true,
		Secure:   s.opts.SecureCookies || authctx.SecureTransport(ctx),
		SameSite: http.SameSiteLaxMode,
	}
}

func errInvalidCredentials() error {
	return connect.NewError(connect.CodeUnauthenticated, errors.New("invalid username or password"))
}

// tooManyAttempts is the one refusal for a locked handle and for a
// throttled address, so the form never says which it was.
const tooManyAttempts = "too many attempts; try again later"

func errLockedOut(wait time.Duration) error {
	secs := int(wait.Round(time.Second).Seconds())
	if secs < 1 {
		secs = 1
	}
	// The message says nothing about how long or why: the wait is in the
	// header for a client that wants it, not on the form for a guesser.
	err := connect.NewError(connect.CodeResourceExhausted, errors.New(tooManyAttempts))
	err.Meta().Set("Retry-After", fmt.Sprint(secs))
	return err
}
