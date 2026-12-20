package auth

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Cookie renewal: the interceptor sends an app session's cookie again, same
// token, at most once a day. See docs/architecture/identity.md → Sessions.

// cookieRenewEvery is how often a session's cookie is sent again, at most.
const cookieRenewEvery = 24 * time.Hour

// cookieRenewals is which sessions' cookies were sent again since the
// window began. A new window forgets them all, which keeps it no bigger
// than a day's sessions. Per process: a restart only renews early.
type cookieRenewals struct {
	mu    sync.Mutex
	since time.Time
	sent  map[string]struct{}
}

// take says whether sessionID's cookie is due now, and if so counts it as
// sent.
func (r *cookieRenewals) take(sessionID string, now time.Time) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.sent == nil || now.Sub(r.since) >= cookieRenewEvery {
		r.since, r.sent = now, map[string]struct{}{}
	}
	if _, done := r.sent[sessionID]; done {
		return false
	}
	r.sent[sessionID] = struct{}{}
	return true
}

// renewCookie adds the session cookie to a response, once a day per
// session, unless the response already sets it: signing in, out or
// confirming it's you each set their own, which must stand.
func (s *Service) renewCookie(ctx context.Context, header http.Header, sessionID, token string) {
	for _, set := range header.Values("Set-Cookie") {
		if strings.HasPrefix(set, SessionCookieName+"=") {
			return
		}
	}
	if !s.renewals.take(sessionID, time.Now()) {
		return
	}
	header.Add("Set-Cookie", s.sessionCookie(ctx, token, appSessionLifetime).String())
}
