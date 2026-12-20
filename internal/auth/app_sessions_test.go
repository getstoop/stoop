package auth_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/gen/stoop/auth/v1/authv1connect"
	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

const (
	desktopUA = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Stoop-Desktop/1.4.0"
	mobileUA  = "Stoop-Mobile/2.0.0 (ios)"
	browserUA = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140.0 Safari/537.36"
	appDays   = 90
)

// signInAs logs name in with a User-Agent and returns the session token.
func signInAs(t *testing.T, svc *auth.Service, name, userAgent string) string {
	t.Helper()
	ctx := context.Background()
	_, _ = svc.Register(ctx, connect.NewRequest(&authv1.RegisterRequest{Username: name, Password: casePassword}))
	req := connect.NewRequest(&authv1.LoginRequest{Username: name, Password: casePassword})
	req.Header().Set("User-Agent", userAgent)
	login, err := svc.Login(ctx, req)
	if err != nil {
		t.Fatalf("login %s: %v", name, err)
	}
	return login.Msg.Token
}

// sessionRow is what a session's row says about its lifetime.
type sessionRow struct {
	expiresAt time.Time
	extends   bool
}

func readSession(t *testing.T, svc *auth.Service, pool *pgxpool.Pool, token string) sessionRow {
	t.Helper()
	id := asSession(t, svc, token)
	ident, _ := authctx.From(id)
	var row sessionRow
	if err := pool.QueryRow(context.Background(),
		`SELECT expires_at, extends_on_use FROM credentials WHERE id = $1`, ident.SessionID,
	).Scan(&row.expiresAt, &row.extends); err != nil {
		t.Fatal(err)
	}
	return row
}

// lastUsedLongAgo makes the session's next use one that is recorded (the
// touch is throttled to once a minute) and gives it a near expiry, so a
// moved expiry shows.
func lastUsedLongAgo(t *testing.T, pool *pgxpool.Pool, token string, svc *auth.Service) {
	t.Helper()
	ident, _ := authctx.From(asSession(t, svc, token))
	if _, err := pool.Exec(context.Background(),
		`UPDATE credentials SET last_used_at = now() - interval '2 days', expires_at = now() + interval '1 day' WHERE id = $1`,
		ident.SessionID); err != nil {
		t.Fatal(err)
	}
}

func near(got, want time.Time) bool {
	d := got.Sub(want)
	return d > -time.Minute && d < time.Minute
}

// An app's sign-in gets a 90-day session marked to extend; a browser's
// gets the configured lifetime and no mark.
func TestAppSignInExtendsOnUse(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	signIn(t, svc, "owner", casePassword)

	for _, tc := range []struct {
		name, ua string
		extends  bool
		days     int
	}{
		{"desktop", desktopUA, true, appDays},
		{"mobile", mobileUA, true, appDays},
		{"browser", browserUA, false, 30},
		{"nothing", "", false, 30},
	} {
		t.Run(tc.name, func(t *testing.T) {
			row := readSession(t, svc, pool, signInAs(t, svc, "who"+tc.name, tc.ua))
			if row.extends != tc.extends {
				t.Errorf("extends_on_use = %v, want %v", row.extends, tc.extends)
			}
			if want := time.Now().Add(time.Duration(tc.days) * 24 * time.Hour); !near(row.expiresAt, want) {
				t.Errorf("expires %v, want about %v", row.expiresAt, want)
			}
		})
	}
}

// A use moves an app session's expiry on, same row, same token, and
// leaves a browser session's where it was.
func TestUseExtendsOnlyAppSessions(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	signIn(t, svc, "owner", casePassword)

	app := signInAs(t, svc, "ada", mobileUA)
	lastUsedLongAgo(t, pool, app, svc)
	// readSession verifies the token first: that is the recorded use.
	if got := readSession(t, svc, pool, app); !near(got.expiresAt, time.Now().Add(appDays*24*time.Hour)) {
		t.Errorf("app session expires %v after use, want about 90 days out", got.expiresAt)
	}

	browser := signInAs(t, svc, "bea", browserUA)
	lastUsedLongAgo(t, pool, browser, svc)
	if got := readSession(t, svc, pool, browser); !near(got.expiresAt, time.Now().Add(24*time.Hour)) {
		t.Errorf("browser session expires %v after use, want unmoved, about a day out", got.expiresAt)
	}
}

// Keeping an app session alive is not signing in: one older than 30
// minutes is still refused a change that needs a recent sign-in, however
// recently it was used.
func TestExtendedSessionIsNotARecentSignIn(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	signIn(t, svc, "owner", casePassword)

	token := signInAs(t, svc, "ada", desktopUA)
	ageSession(t, pool, asSession(t, svc, token))
	lastUsedLongAgo(t, pool, token, svc)
	if row := readSession(t, svc, pool, token); !row.extends || !near(row.expiresAt, time.Now().Add(appDays*24*time.Hour)) {
		t.Fatalf("the session wasn't extended: extends=%v expires %v", row.extends, row.expiresAt)
	}
	_, err := svc.ChangePassword(asSession(t, svc, token),
		connect.NewRequest(&authv1.ChangePasswordRequest{NewPassword: "a brand new password"}))
	if codeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), "sign in again first") {
		t.Fatalf("extended session older than 30 minutes: want failed_precondition, got %v", err)
	}
}

// Confirming it's you from an app makes another app session.
func TestReauthenticateFromAnAppExtends(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	signIn(t, svc, "owner", casePassword)

	for name, ua := range map[string]string{"ada": desktopUA, "milo": mobileUA} {
		old := signInAs(t, svc, name, ua)
		req := connect.NewRequest(&authv1.ReauthenticateRequest{Password: casePassword})
		req.Header().Set("User-Agent", ua)
		resp, err := svc.Reauthenticate(asSession(t, svc, old), req)
		if err != nil {
			t.Fatal(err)
		}
		row := readSession(t, svc, pool, resp.Msg.Token)
		if !row.extends || !near(row.expiresAt, time.Now().Add(appDays*24*time.Hour)) {
			t.Errorf("%s: confirmed session extends=%v expires %v, want an app session", ua, row.extends, row.expiresAt)
		}
		if !isRecent(t, svc, resp.Msg.Token) {
			t.Errorf("%s: the confirmed session isn't a recent sign-in", ua)
		}
	}
}

// The interceptor sends a desktop app's cookie session back with the same
// token and a fresh 90 days, once a day, and never to a bearer client or
// a browser.
func TestInterceptorRenewsAppCookie(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2, Procedures: map[string]authctx.Rule{
		authv1connect.AuthServiceGetMeProcedure: {},
	}})
	signIn(t, svc, "owner", casePassword)
	mux := http.NewServeMux()
	mux.Handle(authv1connect.NewAuthServiceHandler(svc, connect.WithInterceptors(svc.NewInterceptor())))
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	client := authv1connect.NewAuthServiceClient(server.Client(), server.URL)

	// renewed calls GetMe holding token in the cookie, or as a bearer, and
	// returns the session cookie the response set, if any.
	renewed := func(token string, bearer bool) *http.Cookie {
		t.Helper()
		req := connect.NewRequest(&authv1.GetMeRequest{})
		if bearer {
			req.Header().Set("Authorization", "Bearer "+token)
		} else {
			req.Header().Set("Cookie", auth.SessionCookieName+"="+token)
		}
		resp, err := client.GetMe(context.Background(), req)
		if err != nil {
			t.Fatal(err)
		}
		for _, line := range resp.Header().Values("Set-Cookie") {
			if c, err := http.ParseSetCookie(line); err == nil && c.Name == auth.SessionCookieName {
				return c
			}
		}
		return nil
	}

	desktop := signInAs(t, svc, "ada", desktopUA)
	cookie := renewed(desktop, false)
	if cookie == nil {
		t.Fatal("the desktop app's cookie wasn't renewed")
	}
	if cookie.Value != desktop {
		t.Error("the renewed cookie carries another token")
	}
	if cookie.MaxAge != appDays*24*60*60 || !cookie.HttpOnly {
		t.Errorf("renewed cookie MaxAge %d HttpOnly %v, want 90 days, HttpOnly", cookie.MaxAge, cookie.HttpOnly)
	}
	if renewed(desktop, false) != nil {
		t.Error("renewed again the same day")
	}

	if renewed(signInAs(t, svc, "milo", mobileUA), true) != nil {
		t.Error("a bearer client was sent a cookie")
	}
	if renewed(signInAs(t, svc, "bea", browserUA), false) != nil {
		t.Error("a browser session's cookie was renewed")
	}
}
