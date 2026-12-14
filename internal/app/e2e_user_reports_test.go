package app_test

import "testing"

func (h *harness) reportUser(token, userID string) reply {
	h.t.Helper()
	return h.rpc(token, chatService+"ReportUser", map[string]any{"userId": userID, "reason": "REPORT_REASON_HARASSMENT"})
}

// userReports is the server's cases about people as the caller is shown
// them.
func (h *harness) userReports(token string, closed bool) []map[string]any {
	h.t.Helper()
	var out []map[string]any
	listed := h.rpc(token, chatService+"ListUserReports", map[string]any{"closed": closed}).expect(h.t, "ok")
	for _, report := range listed.list("reports") {
		if object, ok := report.(map[string]any); ok {
			out = append(out, object)
		}
	}
	return out
}

// Reporting a person, end to end: any person files, through a session
// or a token carrying preferences.manage, never a bot; only server admins
// list and close; deactivating goes through the Accounts page's own path
// with its refusals.
func TestE2EUserReports(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey") // first: admin and owner
	ada, bea, dee := site.person("ada"), site.person("bea"), site.person("dee")
	caseyID, adaID, beaID, deeID := site.userID(casey), site.userID(ada), site.userID(bea), site.userID(dee)
	site.rpc(casey, "stoop.instance.v1.InstanceService/SetUserRole", map[string]any{
		"userId": deeID, "role": "INSTANCE_ROLE_ADMIN",
	}).expect(t, "ok")

	// Nobody signed out, not yourself, not without a reason, nobody
	// unknown, and never a bot either way.
	site.reportUser("", beaID).expect(t, "unauthenticated")
	site.reportUser(ada, adaID).expect(t, "failed_precondition", "yourself")
	site.rpc(ada, chatService+"ReportUser", map[string]any{"userId": beaID}).expect(t, "invalid_argument", "reason")
	site.reportUser(ada, "018f0000-0000-7000-8000-000000000000").expect(t, "not_found")
	botID := site.bot(casey, "uptime")
	site.reportUser(ada, botID).expect(t, "failed_precondition", "bot")
	porch, _ := site.space(casey, "Porch")
	site.addBot(casey, botID, porch)
	site.reportUser(site.botToken(casey, botID, porch, "messages.read"), beaID).expect(t, "permission_denied")

	// The answer is the same for the first report, a repeat, and a
	// second person's; a token needs preferences.manage.
	first := site.reportUser(ada, beaID).expect(t, "ok")
	repeat := site.reportUser(ada, beaID).expect(t, "ok")
	joined := site.reportUser(dee, beaID).expect(t, "ok")
	if first.raw != repeat.raw || first.raw != joined.raw {
		t.Errorf("the answers differ: %q, %q, %q", first.raw, repeat.raw, joined.raw)
	}
	site.reportUser(site.pat(ada, "messages.read"), caseyID).expect(t, "permission_denied")
	site.reportUser(site.pat(ada, "preferences.manage"), caseyID).expect(t, "ok")
	site.reportUser(ada, deeID).expect(t, "ok")

	// Members can't list; a token needs instance.users.manage.
	site.rpc(ada, chatService+"ListUserReports", map[string]any{}).expect(t, "permission_denied")
	site.rpc(site.pat(casey, "preferences.manage"), chatService+"ListUserReports", map[string]any{}).expect(t, "permission_denied")
	if open := site.userReports(site.pat(casey, "instance.users.manage"), false); len(open) != 2 {
		t.Errorf("the owner's token sees %d cases, want 2 (not the one about casey)", len(open))
	}

	// Dee sees the cases about bea and casey, never the one about her.
	byName := map[string]map[string]any{}
	for _, report := range site.userReports(dee, false) {
		subject, _ := report["subject"].(map[string]any)
		byName[subject["username"].(string)] = report
	}
	if len(byName) != 2 || byName["bea"] == nil || byName["casey"] == nil {
		t.Fatalf("dee sees %v", byName)
	}
	aboutBea, aboutCasey := byName["bea"], byName["casey"]
	if filings, _ := aboutBea["filings"].([]any); len(filings) != 2 {
		t.Errorf("filings about bea: %v", aboutBea["filings"])
	}
	if subject := aboutCasey["subject"].(map[string]any); subject["owner"] != true || subject["admin"] != true {
		t.Errorf("casey as a subject: %v", subject)
	}
	var aboutDee string
	for _, report := range site.userReports(casey, false) {
		if report["subject"].(map[string]any)["username"] == "dee" {
			aboutDee = report["id"].(string)
		}
	}
	site.rpc(dee, chatService+"ResolveUserReport", map[string]any{"reportId": aboutDee, "outcome": "USER_REPORT_OUTCOME_DISMISS"}).expect(t, "not_found")
	site.rpc(ada, chatService+"ResolveUserReport", map[string]any{"reportId": aboutBea["id"], "outcome": "USER_REPORT_OUTCOME_DISMISS"}).expect(t, "not_found")

	// Auth's refusals hold: the owner can't be deactivated, and the case
	// stays open.
	site.rpc(dee, chatService+"ResolveUserReport", map[string]any{
		"reportId": aboutCasey["id"], "outcome": "USER_REPORT_OUTCOME_DEACTIVATE",
	}).expect(t, "failed_precondition", "server owner")
	if open := site.userReports(dee, false); len(open) != 2 {
		t.Errorf("after the refusal dee sees %d open cases, want 2", len(open))
	}

	// Dee deactivates bea: her session stops working, and the case reads
	// deactivated. A stale dismiss is refused; deactivating again is done.
	site.rpc(dee, chatService+"ResolveUserReport", map[string]any{
		"reportId": aboutBea["id"], "outcome": "USER_REPORT_OUTCOME_DEACTIVATE",
	}).expect(t, "ok")
	site.rpc(bea, "stoop.auth.v1.AuthService/GetMe", map[string]any{}).expect(t, "unauthenticated")
	site.rpc(casey, chatService+"ResolveUserReport", map[string]any{
		"reportId": aboutBea["id"], "outcome": "USER_REPORT_OUTCOME_DISMISS",
	}).expect(t, "failed_precondition", "already closed")
	site.rpc(casey, chatService+"ResolveUserReport", map[string]any{
		"reportId": aboutBea["id"], "outcome": "USER_REPORT_OUTCOME_DEACTIVATE",
	}).expect(t, "ok")
	closed := site.userReports(casey, true)
	if len(closed) != 1 || closed[0]["status"] != "USER_REPORT_STATUS_DEACTIVATED" ||
		closed[0]["subject"].(map[string]any)["deactivated"] != true ||
		closed[0]["closedBy"].(map[string]any)["username"] != "dee" {
		t.Errorf("closed: %v", closed)
	}

	// Reporting a deactivated account is answered as any other.
	if again := site.reportUser(ada, beaID).expect(t, "ok"); again.raw != first.raw {
		t.Errorf("reporting a deactivated account answered %q", again.raw)
	}
	if closed := site.userReports(casey, true); len(closed) != 1 {
		t.Errorf("a report of a deactivated account opened a case")
	}
}
