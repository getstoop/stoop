package app_test

import "testing"

// STOOP-628: the server records the highest terms version an account
// accepted, shows it on GetMe, and refuses nothing on account of terms.
func TestE2EAcceptTerms(t *testing.T) {
	server := newHarness(t)
	casey := server.person("casey")
	ada := server.person("ada")
	const accept = "stoop.auth.v1.AuthService/AcceptTerms"

	acceptedOnMe := func(token string) float64 {
		t.Helper()
		user, _ := server.rpc(token, "stoop.auth.v1.AuthService/GetMe", map[string]any{}).expect(t, "ok").body["user"].(map[string]any)
		version, _ := user["acceptedTermsVersion"].(float64)
		return version
	}
	acceptedNow := func(r reply) float64 {
		version, _ := r.body["acceptedTermsVersion"].(float64)
		return version
	}

	// A new account has accepted nothing, and is refused nothing for it.
	if got := acceptedOnMe(ada); got != 0 {
		t.Errorf("new account's accepted version = %v, want 0", got)
	}
	porch, general := server.space(casey, "Porch")
	server.join(ada, server.invite(casey, porch))
	server.send(ada, general, "no terms yet").expect(t, "ok")

	// Accepting records the version, on the answer and on GetMe.
	if got := acceptedNow(server.rpc(ada, accept, map[string]any{"version": 3}).expect(t, "ok")); got != 3 {
		t.Errorf("accepting 3 answered %v", got)
	}
	if got := acceptedOnMe(ada); got != 3 {
		t.Errorf("GetMe after accepting 3 = %v", got)
	}
	// Login carries it too.
	login := server.rpc("", "stoop.auth.v1.AuthService/Login", map[string]any{"username": "ada", "password": password}).expect(t, "ok")
	if user, _ := login.body["user"].(map[string]any); user["acceptedTermsVersion"] != float64(3) {
		t.Errorf("Login user = %v, want acceptedTermsVersion 3", user)
	}

	// It only moves forward, and the same version again is harmless.
	if got := acceptedNow(server.rpc(ada, accept, map[string]any{"version": 2}).expect(t, "ok")); got != 3 {
		t.Errorf("accepting an older 2 answered %v, want 3", got)
	}
	if got := acceptedNow(server.rpc(ada, accept, map[string]any{"version": 3}).expect(t, "ok")); got != 3 {
		t.Errorf("accepting 3 again answered %v", got)
	}
	if got := acceptedNow(server.rpc(ada, accept, map[string]any{"version": 4}).expect(t, "ok")); got != 4 {
		t.Errorf("accepting 4 answered %v", got)
	}

	// A version below 1 is refused and changes nothing.
	for _, bad := range []int{0, -1} {
		if got := server.rpc(ada, accept, map[string]any{"version": bad}).expect(t, "invalid_argument").field(); got != "version" {
			t.Errorf("version %d: refusal names field %q", bad, got)
		}
	}
	if got := acceptedOnMe(ada); got != 4 {
		t.Errorf("a refused call changed the version to %v", got)
	}

	// It is one person's own: others are untouched.
	if got := acceptedOnMe(casey); got != 0 {
		t.Errorf("casey's version after ada accepted = %v", got)
	}

	// It needs a signed-in caller.
	server.rpc("", accept, map[string]any{"version": 1}).expect(t, "unauthenticated")

	// A personal token needs profile.manage, as other own-account writes do.
	server.rpc(server.pat(casey, "messages.read"), accept, map[string]any{"version": 1}).expect(t, "permission_denied")
	if got := acceptedOnMe(casey); got != 0 {
		t.Errorf("a narrow token recorded version %v", got)
	}
	server.rpc(server.pat(casey, "profile.manage"), accept, map[string]any{"version": 1}).expect(t, "ok")

	// A bot never accepts terms: its token can't carry profile.manage,
	// and one without it is refused.
	botID := server.bot(casey, "uptime")
	botSpace, _ := server.space(casey, "Bot porch")
	server.addBot(casey, botID, botSpace)
	server.mintBotToken(casey, botID, botSpace, "profile.manage").expect(t, "invalid_argument", "change your profile")
	server.rpc(server.botToken(casey, botID, botSpace, "space.read"), accept, map[string]any{"version": 1}).expect(t, "permission_denied")
}
