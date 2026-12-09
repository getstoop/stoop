package auth_test

import (
	"context"
	"net/http"
	"testing"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The first session of the server's first account counts as a recent
// sign-in for ninety minutes, so first-run setup isn't interrupted to
// confirm it's you (STOOP-653). These move the clock rather than ageSession,
// which takes that window away.

// timePasses moves every session's clock on: it was made that much
// earlier, and a longer window, where there is one, ends that much sooner.
func timePasses(t *testing.T, pool *pgxpool.Pool, interval string) {
	t.Helper()
	if _, err := pool.Exec(context.Background(),
		`UPDATE credentials SET created_at = created_at - $1::interval, recent_until = recent_until - $1::interval`,
		interval); err != nil {
		t.Fatal(err)
	}
}

// countsAsRecent tries a change that needs a recent sign-in and changes
// nothing else about the account's sessions.
func countsAsRecent(t *testing.T, svc *auth.Service, token string) bool {
	t.Helper()
	_, err := svc.CreatePersonalToken(asSession(t, svc, token), connect.NewRequest(&authv1.CreatePersonalTokenRequest{
		Name: "script", Permissions: readOnly, ExpiresInDays: 30,
	}))
	if err != nil && codeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("create a token: %v", err)
	}
	return err == nil
}

// longerWindow reports whether the session behind token is listed with
// the longer window.
func longerWindow(t *testing.T, svc *auth.Service, token string) bool {
	t.Helper()
	res, err := svc.ListSessions(asSession(t, svc, token), connect.NewRequest(&authv1.ListSessionsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	for _, session := range res.Msg.Sessions {
		if session.Current {
			return session.RecentUntil != nil
		}
	}
	t.Fatal("the calling session isn't listed")
	return false
}

func TestFirstSessionCountsAsRecentForSetup(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	_, first := signIn(t, svc, "owner", casePassword)
	if !longerWindow(t, svc, first) {
		t.Fatal("the first account's first session isn't listed with the longer window")
	}

	timePasses(t, pool, "6 minutes")
	if !countsAsRecent(t, svc, first) {
		t.Fatal("six minutes in: the first session should still count as a recent sign-in")
	}
	// The same session, presented as a token: never a sign-in.
	id, _ := authctx.From(asSession(t, svc, first))
	id.SessionID = ""
	id.Credential.Kind = authctx.CredentialPersonalToken
	_, err := svc.ChangePassword(authctx.WithIdentity(context.Background(), id),
		connect.NewRequest(&authv1.ChangePasswordRequest{NewPassword: "a brand new password"}))
	if codeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("as a token: want failed_precondition, got %v", err)
	}

	timePasses(t, pool, "83 minutes")
	if !countsAsRecent(t, svc, first) {
		t.Fatal("eighty-nine minutes in: the first session should still count as a recent sign-in")
	}
	timePasses(t, pool, "2 minutes")
	if countsAsRecent(t, svc, first) {
		t.Fatal("ninety-one minutes in: the first session still counts as a recent sign-in")
	}
}

// Only that one session: not the same person signing in again (another
// browser, or after signing out), not the session that replaces it when
// they confirm it's them, and no other account's.
func TestOnlyTheFirstSessionGetsTheLongerWindow(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	ownerCtx, first := signIn(t, svc, "owner", casePassword)

	_, second := signIn(t, svc, "owner", casePassword)
	_, member := signIn(t, svc, "member", casePassword)
	replaced, err := svc.Reauthenticate(ownerCtx, connect.NewRequest(&authv1.ReauthenticateRequest{Password: casePassword}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.VerifyToken(context.Background(), first); err == nil {
		t.Fatal("confirming left the first session in place")
	}
	// Signed out in the other browser and in again, with the first
	// session gone: the window went with it.
	if _, err := svc.Logout(asSession(t, svc, second), connect.NewRequest(&authv1.LogoutRequest{})); err != nil {
		t.Fatal(err)
	}
	_, again := signIn(t, svc, "owner", casePassword)

	others := map[string]string{
		"the session that replaced the first": replaced.Msg.Token,
		"the first account signed in again":   again,
		"a second account's first session":    member,
	}
	for name, token := range others {
		if longerWindow(t, svc, token) {
			t.Errorf("%s is listed with the longer window", name)
		}
	}
	timePasses(t, pool, "6 minutes")
	for name, token := range others {
		if countsAsRecent(t, svc, token) {
			t.Errorf("%s counts as a recent sign-in six minutes in", name)
		}
	}
}

// The first account made, its first sign-in long after (a closed tab, an
// account made by a script): that is not first-run setup, and a later
// sign-in doesn't get the window either.
func TestALateFirstSignInGetsNoLongerWindow(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	ctx := context.Background()
	if _, err := svc.Register(ctx, connect.NewRequest(&authv1.RegisterRequest{Username: "owner", Password: casePassword})); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE users SET created_at = created_at - interval '91 minutes'`); err != nil {
		t.Fatal(err)
	}
	_, late := signIn(t, svc, "owner", casePassword)
	_, next := signIn(t, svc, "owner", casePassword)
	for name, token := range map[string]string{"the late first session": late, "the one after it": next} {
		if longerWindow(t, svc, token) {
			t.Errorf("%s is listed with the longer window", name)
		}
	}
	timePasses(t, pool, "6 minutes")
	if countsAsRecent(t, svc, late) {
		t.Error("the late first session counts as a recent sign-in six minutes in")
	}
}

// The same person in a second browser while the first session lives.
func TestASecondBrowserGetsNoLongerWindow(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	_, first := signIn(t, svc, "owner", casePassword)
	_, second := signIn(t, svc, "owner", casePassword)
	if longerWindow(t, svc, second) {
		t.Error("the second session is listed with the longer window")
	}
	timePasses(t, pool, "6 minutes")
	if countsAsRecent(t, svc, second) {
		t.Error("the second session counts as a recent sign-in six minutes in")
	}
	if !countsAsRecent(t, svc, first) {
		t.Error("the first session lost its window to the second")
	}
}

// A provider can be configured from the environment before anyone has an
// account, so the first account can be made by signing in with one. Its
// session gets the window the same way; the next sign-in, a provider
// confirmation, and the next person don't.
func TestFirstSessionFromAProvider(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	svc.UseRegistrationPorts(&fakePolicy{policy: auth.PolicyOpen}, nil)
	rig := newSocialRig(t, svc)
	rig.idp.sub, rig.idp.claims = "sub-owner", map[string]any{"preferred_username": "owner"}

	browser := &http.Client{}
	if loc := rig.run(t, browser, "/auth/oidc/sso/start"); loc != "/?welcome=1" {
		t.Fatalf("register landed on %q", loc)
	}
	first := rig.sessionToken(t, browser)
	var owner bool
	if err := pool.QueryRow(context.Background(), `SELECT is_owner FROM users WHERE username = 'owner'`).Scan(&owner); err != nil || !owner {
		t.Fatalf("the first account made through a provider isn't the owner: %v", err)
	}
	if !longerWindow(t, svc, first) {
		t.Fatal("the first account's first session isn't listed with the longer window")
	}

	elsewhere := &http.Client{}
	rig.run(t, elsewhere, "/auth/oidc/sso/start")
	second := rig.sessionToken(t, elsewhere)

	rig.idp.sub, rig.idp.claims = "sub-member", map[string]any{"preferred_username": "member"}
	other := &http.Client{}
	rig.run(t, other, "/auth/oidc/sso/start")
	member := rig.sessionToken(t, other)

	timePasses(t, pool, "6 minutes")
	if !countsAsRecent(t, svc, first) {
		t.Error("six minutes in: the first session should still count as a recent sign-in")
	}
	for name, token := range map[string]string{
		"the first account's second session": second,
		"a second account's first session":   member,
	} {
		if longerWindow(t, svc, token) || countsAsRecent(t, svc, token) {
			t.Errorf("%s has the longer window", name)
		}
	}

	// Confirming with the provider replaces the first session with an
	// ordinary one.
	rig.idp.sub = "sub-owner"
	if loc := rig.run(t, browser, "/auth/oidc/sso/start?reauth=1&redirect=/profile"); loc != "/profile" {
		t.Fatalf("reauth landed on %q", loc)
	}
	replaced := rig.sessionToken(t, browser)
	if replaced == first {
		t.Fatal("the session wasn't replaced")
	}
	if longerWindow(t, svc, replaced) {
		t.Error("the session that replaced the first is listed with the longer window")
	}
	timePasses(t, pool, "6 minutes")
	if countsAsRecent(t, svc, replaced) {
		t.Error("the session that replaced the first counts as a recent sign-in six minutes in")
	}
}
