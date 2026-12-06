package app_test

import (
	"fmt"
	"sync"
	"testing"
)

func (h *harness) reportMessage(token, messageID string) reply {
	h.t.Helper()
	return h.rpc(token, chatService+"ReportMessage", map[string]any{"messageId": messageID, "reason": "REPORT_REASON_SPAM"})
}

// reports is a space's cases as the caller is shown them.
func (h *harness) reports(token, spaceID string, closed bool) []map[string]any {
	h.t.Helper()
	var out []map[string]any
	listed := h.rpc(token, chatService+"ListMessageReports", map[string]any{"spaceId": spaceID, "closed": closed}).expect(h.t, "ok")
	for _, report := range listed.list("reports") {
		if object, ok := report.(map[string]any); ok {
			out = append(out, object)
		}
	}
	return out
}

// Who may report, list and close: a member reports and learns nothing
// more; only moderators list and close; a moderator is never shown, and
// cannot close, a case about their own message.
func TestE2EReportsPermissions(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	ada, bea, dee, stranger := site.person("ada"), site.person("bea"), site.person("dee"), site.person("stranger")
	code := site.invite(casey, stoop)
	for _, person := range []string{ada, bea, dee} {
		site.join(person, code)
	}
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{
		"spaceId": stoop, "userId": site.userID(dee), "role": "SPACE_ROLE_ADMIN",
	}).expect(t, "ok")

	byBea := site.send(bea, general, "buy my coins").expect(t, "ok").str("message.id")
	byDee := site.send(dee, general, "an admin being rude").expect(t, "ok").str("message.id")

	// Nobody without a session, and nobody outside the space.
	site.reportMessage("", byBea).expect(t, "unauthenticated")
	site.reportMessage(stranger, byBea).expect(t, "permission_denied")
	// Not your own, and not without a reason.
	site.reportMessage(bea, byBea).expect(t, "failed_precondition", "your own message")
	site.rpc(ada, chatService+"ReportMessage", map[string]any{"messageId": byBea}).expect(t, "invalid_argument", "reason")

	// The answer is the same for the first report, a repeat, and a
	// second person's.
	first := site.reportMessage(ada, byBea).expect(t, "ok")
	repeat := site.reportMessage(ada, byBea).expect(t, "ok")
	joined := site.reportMessage(dee, byBea).expect(t, "ok")
	if first.raw != repeat.raw || first.raw != joined.raw {
		t.Errorf("the answers differ: %q, %q, %q", first.raw, repeat.raw, joined.raw)
	}
	site.reportMessage(ada, byDee).expect(t, "ok")

	// A token that only reads may report; listing takes messages.moderate
	// on the credential as well as the role.
	site.reportMessage(site.pat(ada, "messages.read"), byBea).expect(t, "ok")
	site.reportMessage(site.pat(ada, "messages.post"), byBea).expect(t, "permission_denied")
	site.rpc(site.pat(casey, "messages.read"), chatService+"ListMessageReports", map[string]any{"spaceId": stoop}).expect(t, "permission_denied")

	// A token that moderates and does not read lists the copies, with no
	// message to open.
	for _, report := range site.reports(site.pat(casey, "messages.moderate"), stoop, false) {
		if report["snapshotText"] == "" || report["messageId"] != nil || report["currentText"] != nil {
			t.Errorf("a token without messages.read is shown %v", report)
		}
	}
	// Members can't list or close, the reporter included.
	for _, member := range []string{ada, bea} {
		site.rpc(member, chatService+"ListMessageReports", map[string]any{"spaceId": stoop}).expect(t, "permission_denied")
	}
	site.rpc(stranger, chatService+"ListMessageReports", map[string]any{"spaceId": stoop}).expect(t, "permission_denied")

	// The owner sees both cases, with who reported and why.
	open := site.reports(casey, stoop, false)
	if len(open) != 2 {
		t.Fatalf("the owner sees %d open cases, want 2", len(open))
	}
	aboutDee, aboutBea := open[0], open[1]
	if aboutBea["snapshotText"] != "buy my coins" || aboutBea["messageId"] != byBea || aboutBea["channelName"] != "general" {
		t.Errorf("the case about bea's message: %v", aboutBea)
	}
	filings, _ := aboutBea["filings"].([]any)
	if len(filings) != 2 {
		t.Fatalf("filings = %v", aboutBea["filings"])
	}
	if filing := filings[0].(map[string]any); filing["reason"] != "REPORT_REASON_SPAM" || filing["reporter"].(map[string]any)["username"] != "ada" {
		t.Errorf("the first filing: %v", filing)
	}

	// Dee moderates, and is shown everything but the case about her own
	// message; she can't close that one, by either outcome.
	deeSees := site.reports(dee, stoop, false)
	if len(deeSees) != 1 || deeSees[0]["id"] != aboutBea["id"] {
		t.Fatalf("dee sees %v", deeSees)
	}
	for _, outcome := range []string{"MESSAGE_REPORT_OUTCOME_DISMISS", "MESSAGE_REPORT_OUTCOME_REMOVE"} {
		site.rpc(dee, chatService+"ResolveMessageReport", map[string]any{"reportId": aboutDee["id"], "outcome": outcome}).expect(t, "not_found")
	}
	// A member can't close anything, and is told no more than for an id
	// that names no case.
	site.rpc(ada, chatService+"ResolveMessageReport", map[string]any{
		"reportId": aboutBea["id"], "outcome": "MESSAGE_REPORT_OUTCOME_DISMISS",
	}).expect(t, "not_found")
	site.rpc(ada, chatService+"ResolveMessageReport", map[string]any{
		"reportId": "018f0000-0000-7000-8000-000000000000", "outcome": "MESSAGE_REPORT_OUTCOME_DISMISS",
	}).expect(t, "not_found")

	// Dee removes bea's message: the channel sees an ordinary deletion.
	site.rpc(dee, chatService+"ResolveMessageReport", map[string]any{
		"reportId": aboutBea["id"], "outcome": "MESSAGE_REPORT_OUTCOME_REMOVE",
	}).expect(t, "ok")
	for _, message := range site.messages(ada, general) {
		if message["id"] == byBea {
			t.Errorf("the removed message is still in the channel")
		}
	}
	// The owner dismisses the one about dee; a second close changes nothing.
	for range 2 {
		site.rpc(casey, chatService+"ResolveMessageReport", map[string]any{
			"reportId": aboutDee["id"], "outcome": "MESSAGE_REPORT_OUTCOME_DISMISS",
		}).expect(t, "ok")
	}
	if left := site.reports(casey, stoop, false); len(left) != 0 {
		t.Errorf("open cases left: %v", left)
	}
	closed := site.reports(casey, stoop, true)
	if len(closed) != 2 || closed[0]["status"] != "MESSAGE_REPORT_STATUS_DISMISSED" || closed[1]["status"] != "MESSAGE_REPORT_STATUS_REMOVED" {
		t.Fatalf("closed cases: %v", closed)
	}
	if closed[1]["closedBy"].(map[string]any)["username"] != "dee" || closed[1]["closedAt"] == nil {
		t.Errorf("the removed case: %v", closed[1])
	}
	// Dee's closed list leaves her own out too.
	if deeClosed := site.reports(dee, stoop, true); len(deeClosed) != 1 {
		t.Errorf("dee sees %d closed cases, want 1", len(deeClosed))
	}
}

// A report from a private channel shows one message to a moderator who
// is not in it, and lets them remove it; nothing else of the channel
// opens.
func TestE2EReportsPrivateChannel(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, _ := site.space(casey, "The Stoop")
	ada, bea, cal, dee := site.person("ada"), site.person("bea"), site.person("cal"), site.person("dee")
	code := site.invite(casey, stoop)
	for _, person := range []string{ada, bea, cal, dee} {
		site.join(person, code)
	}
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{
		"spaceId": stoop, "userId": site.userID(dee), "role": "SPACE_ROLE_ADMIN",
	}).expect(t, "ok")
	captains := site.rpc(casey, chatService+"CreateChannel", map[string]any{
		"spaceId": stoop, "name": "captains", "private": true,
	}).expect(t, "ok").str("channel.id")
	site.rpc(casey, chatService+"AddChannelMembers", map[string]any{
		"channelId": captains, "userIds": []string{site.userID(ada), site.userID(bea)},
	}).expect(t, "ok")
	secret := site.send(bea, captains, "the surprise is cancelled").expect(t, "ok").str("message.id")

	// Cal is in the space and not the channel: the report is refused as
	// any read of the channel is.
	site.reportMessage(cal, secret).expect(t, "not_found")
	// Ada is in it.
	site.reportMessage(ada, secret).expect(t, "ok")

	// Dee moderates the space from outside the channel: she is shown the
	// copy, with no message to open, and still reads nothing there.
	site.list(dee, captains).expect(t, "not_found")
	open := site.reports(dee, stoop, false)
	if len(open) != 1 || open[0]["snapshotText"] != "the surprise is cancelled" || open[0]["channelName"] != "captains" {
		t.Fatalf("dee sees %v", open)
	}
	if id, _ := open[0]["messageId"].(string); id != "" {
		t.Errorf("a moderator outside the channel is handed message id %q", id)
	}
	// Casey is in the channel, and is.
	if inside := site.reports(casey, stoop, false); len(inside) != 1 || inside[0]["messageId"] != secret {
		t.Errorf("casey sees %v", inside)
	}

	// Deleting from the channel keeps its rule; the report is the way.
	site.rpc(dee, chatService+"DeleteMessage", map[string]any{"messageId": secret}).expect(t, "not_found")
	site.rpc(dee, chatService+"ResolveMessageReport", map[string]any{
		"reportId": open[0]["id"], "outcome": "MESSAGE_REPORT_OUTCOME_REMOVE",
	}).expect(t, "ok")
	for _, message := range site.messages(ada, captains) {
		if message["id"] == secret {
			t.Errorf("the removed message is still in the channel")
		}
	}
	site.list(dee, captains).expect(t, "not_found")
}

// Many people reporting one message at once open one case.
func TestE2EReportsConcurrent(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	code := site.invite(casey, stoop)
	author := site.person("author")
	site.join(author, code)
	var reporters []string
	for index := range 6 {
		reporter := site.person(fmt.Sprintf("reporter%d", index))
		site.join(reporter, code)
		reporters = append(reporters, reporter)
	}
	messageID := site.send(author, general, "hello").expect(t, "ok").str("message.id")

	var wait sync.WaitGroup
	for _, reporter := range reporters {
		wait.Add(1)
		go func() {
			defer wait.Done()
			site.reportMessage(reporter, messageID).expect(t, "ok")
		}()
	}
	wait.Wait()

	open := site.reports(casey, stoop, false)
	if len(open) != 1 {
		t.Fatalf("open cases = %d, want 1", len(open))
	}
	if filings, _ := open[0]["filings"].([]any); len(filings) != len(reporters) {
		t.Errorf("filings = %d, want %d", len(filings), len(reporters))
	}
}

// A person files ten reports an hour.
func TestE2EReportsRateLimit(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	ada, bea := site.person("ada"), site.person("bea")
	code := site.invite(casey, stoop)
	site.join(ada, code)
	site.join(bea, code)

	for index := range 10 {
		messageID := site.send(casey, general, fmt.Sprintf("message %d", index)).expect(t, "ok").str("message.id")
		site.reportMessage(ada, messageID).expect(t, "ok")
	}
	eleventh := site.send(casey, general, "one more").expect(t, "ok").str("message.id")
	refused := site.reportMessage(ada, eleventh).expect(t, "resource_exhausted", "too many reports")
	// One report comes back every six minutes.
	if got := refused.header.Get("Retry-After"); got != "360" {
		t.Errorf("Retry-After = %q, want 360", got)
	}
	// Someone else is not held to ada's count.
	site.reportMessage(bea, eleventh).expect(t, "ok")
}
