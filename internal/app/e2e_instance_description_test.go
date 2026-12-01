package app_test

import "testing"

// The server's description is public like its name, and only an admin
// sets it.
func TestE2EInstanceDescription(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	ada := site.person("ada")
	const (
		status   = "stoop.instance.v1.InstanceService/GetInstanceStatus"
		settings = "stoop.instance.v1.InstanceService/UpdateSettings"
	)
	published := func() string {
		t.Helper()
		return site.rpc("", status, map[string]any{}).expect(t, "ok").str("instanceDescription")
	}

	if got := published(); got != "" {
		t.Errorf("a new server's description = %q, want none", got)
	}
	site.rpc(ada, settings, map[string]any{"instanceDescription": "Ada's place"}).expect(t, "permission_denied")
	site.rpc("", settings, map[string]any{"instanceDescription": "Anyone's place"}).expect(t, "unauthenticated")
	if got := published(); got != "" {
		t.Errorf("a refused save left the description %q", got)
	}

	saved := site.rpc(casey, settings, map[string]any{"instanceDescription": "  A porch for\nthe whole block  "}).expect(t, "ok")
	const tidy = "A porch for the whole block"
	if got := saved.str("status.instanceDescription"); got != tidy {
		t.Errorf("the save answered %q, want %q", got, tidy)
	}
	if got := published(); got != tidy {
		t.Errorf("signed out, the description reads %q, want %q", got, tidy)
	}

	// Left out, it stays; sent empty, it goes.
	site.rpc(casey, settings, map[string]any{"instanceName": "The Bramblewood"}).expect(t, "ok")
	if got := published(); got != tidy {
		t.Errorf("after renaming the server, the description reads %q", got)
	}
	site.rpc(casey, settings, map[string]any{"instanceDescription": ""}).expect(t, "ok")
	if got := published(); got != "" {
		t.Errorf("a cleared description reads %q", got)
	}
}
