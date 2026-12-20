package auth

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Cookie renewal: the desktop app holds its session in the session cookie,
// which is set at sign-in to last appSessionLifetime. The session itself
// extends on use (VerifyToken), but the cookie would still lapse that long
// after sign-in, so the interceptor sends the same token again with a fresh
// lifetime, about once a day per session. A bearer client (the mobile app)
// keeps its token itself and is never sent one; a browser's session never
// extends, so its cookie is never renewed.
//
// Only the Connect interceptor renews. It sees every call an app makes,
// whichever request happened to record the session's use, so an app in use
// (even one left open for months, whose socket reconnects and re-reads)
// can't keep missing it. A plain-HTTP route (the socket upgrade, a file)
// renews nothing.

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
