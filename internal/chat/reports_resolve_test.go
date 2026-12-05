package chat_test

import (
	"context"
	"sync"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// Dismissing closes the case and leaves the message; a later report of
// the same message opens a new case.
func TestResolveMessageReportDismiss(t *testing.T) {
	fixture := newReportsFixture(t)
	messageID := fixture.send(fixture.bea, "a bad joke", "")
	fixture.mustReport(fixture.ada, messageID)
	reportID := fixture.list(fixture.owner, false)[0].Id

	// A member can't close it, and an unknown outcome is refused.
	if err := fixture.resolve(fixture.ada, reportID, dismiss); code(err) != connect.CodePermissionDenied {
		t.Fatalf("a member dismissing: %v", err)
	}
	if err := fixture.resolve(fixture.owner, reportID, chatv1.MessageReportOutcome_MESSAGE_REPORT_OUTCOME_UNSPECIFIED); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("no outcome: %v", err)
	}

	if err := fixture.resolve(fixture.dee, reportID, dismiss); err != nil {
		t.Fatalf("dismiss: %v", err)
	}
	if !fixture.shown(messageID) {
		t.Error("a dismissed report took the message with it")
	}
	if open := fixture.list(fixture.owner, false); len(open) != 0 {
		t.Errorf("open cases = %d, want 0", len(open))
	}
	closed := fixture.list(fixture.owner, true)
	if len(closed) != 1 || closed[0].Status != chatv1.MessageReportStatus_MESSAGE_REPORT_STATUS_DISMISSED ||
		closed[0].ClosedBy.GetId() != authctx.UserID(fixture.dee) || closed[0].ClosedAt == nil {
		t.Fatalf("closed cases: %+v", closed)
	}

	// Closing it again, either way, succeeds and changes nothing.
	if err := fixture.resolve(fixture.owner, reportID, remove); err != nil {
		t.Fatalf("remove on a closed case: %v", err)
	}
	if !fixture.shown(messageID) {
		t.Error("removing through a closed case deleted the message")
	}
	again := fixture.list(fixture.owner, true)[0]
	if again.Status != chatv1.MessageReportStatus_MESSAGE_REPORT_STATUS_DISMISSED || again.ClosedBy.GetId() != authctx.UserID(fixture.dee) {
		t.Errorf("a closed case changed: %+v", again)
	}

	// Reported again: a new case, and the dismissed one stays closed.
	fixture.mustReport(fixture.cal, messageID)
	open := fixture.list(fixture.owner, false)
	if len(open) != 1 || open[0].Id == reportID || len(open[0].Filings) != 1 {
		t.Fatalf("after a second report: %+v", open)
	}
	if closed := fixture.list(fixture.owner, true); len(closed) != 1 {
		t.Errorf("closed cases = %d, want 1", len(closed))
	}
}

// Removing deletes the message as a moderator's delete would, and the
// channel hears an ordinary deletion.
func TestResolveMessageReportRemove(t *testing.T) {
	fixture := newReportsFixture(t)
	messageID := fixture.send(fixture.bea, "something awful", "")
	fixture.mustReport(fixture.ada, messageID)
	reportID := fixture.list(fixture.owner, false)[0].Id
	sub := fixture.bus.Subscribe("space:" + fixture.spaceID)
	defer sub.Close()

	if err := fixture.resolve(fixture.dee, reportID, remove); err != nil {
		t.Fatalf("remove: %v", err)
	}
	if fixture.shown(messageID) {
		t.Error("the removed message still shows")
	}
	deleted := (<-sub.Events()).GetMessageDeleted()
	if deleted == nil || deleted.MessageId != messageID || deleted.ChannelId != fixture.channelID || deleted.Seq == 0 {
		t.Errorf("the channel heard %+v", deleted)
	}
	select {
	case extra := <-sub.Events():
		t.Errorf("the space heard something more: %v", extra)
	default:
	}

	closed := fixture.list(fixture.owner, true)
	if len(closed) != 1 || closed[0].Status != chatv1.MessageReportStatus_MESSAGE_REPORT_STATUS_REMOVED ||
		closed[0].ClosedBy.GetId() != authctx.UserID(fixture.dee) {
		t.Fatalf("closed cases: %+v", closed)
	}
	// The copy outlives the message; the message itself is not pointed at.
	if closed[0].SnapshotText != "something awful" || closed[0].MessageId != "" || closed[0].CurrentText != nil {
		t.Errorf("the closed case: %+v", closed[0])
	}
	// A second moderator acting on the same case gets an answer.
	if err := fixture.resolve(fixture.owner, reportID, dismiss); err != nil {
		t.Errorf("dismiss after remove: %v", err)
	}
	if got := fixture.list(fixture.owner, true)[0].Status; got != chatv1.MessageReportStatus_MESSAGE_REPORT_STATUS_REMOVED {
		t.Errorf("status after a late dismiss = %v", got)
	}
}

// A root with live replies is kept as a placeholder, and the channel
// hears message_updated, as for any delete of one.
func TestResolveMessageReportRemoveKeepsAPlaceholder(t *testing.T) {
	fixture := newReportsFixture(t)
	root := fixture.send(fixture.bea, "a root", "")
	fixture.send(fixture.cal, "a reply", root)
	fixture.mustReport(fixture.ada, root)
	sub := fixture.bus.Subscribe("space:" + fixture.spaceID)
	defer sub.Close()

	if err := fixture.resolve(fixture.owner, fixture.list(fixture.owner, false)[0].Id, remove); err != nil {
		t.Fatalf("remove: %v", err)
	}
	updated := (<-sub.Events()).GetMessageUpdated()
	if updated == nil || updated.Id != root || !updated.Deleted || updated.Content != "" {
		t.Errorf("the channel heard %+v", updated)
	}
}

// A moderator is not shown a case about their own message and cannot
// close it; another moderator can.
func TestResolveMessageReportNotYourOwn(t *testing.T) {
	fixture := newReportsFixture(t)
	messageID := fixture.send(fixture.dee, "an admin misbehaving", "")
	fixture.mustReport(fixture.ada, messageID)
	reportID := fixture.list(fixture.owner, false)[0].Id

	for _, outcome := range []chatv1.MessageReportOutcome{dismiss, remove} {
		if err := fixture.resolve(fixture.dee, reportID, outcome); code(err) != connect.CodeNotFound {
			t.Errorf("the author closing their own case (%v): %v", outcome, err)
		}
	}
	if open := fixture.list(fixture.owner, false); len(open) != 1 {
		t.Fatalf("open cases = %d, want 1", len(open))
	}
	// A case that does not exist answers the same.
	if err := fixture.resolve(fixture.dee, "018f0000-0000-7000-8000-000000000000", dismiss); code(err) != connect.CodeNotFound {
		t.Errorf("an unknown case: %v", err)
	}
	if err := fixture.resolve(fixture.owner, reportID, remove); err != nil {
		t.Fatalf("another moderator removing: %v", err)
	}
}

// Deleting a reported message in its channel closes the case as removed,
// by whoever deleted it.
func TestDeletingAReportedMessageClosesItsCase(t *testing.T) {
	fixture := newReportsFixture(t)
	byAuthor := fixture.send(fixture.bea, "regretted", "")
	byModerator := fixture.send(fixture.bea, "caught", "")
	root := fixture.send(fixture.bea, "a thread", "")
	reply := fixture.send(fixture.cal, "a reply in it", root)
	for _, id := range []string{byAuthor, byModerator, root, reply} {
		fixture.mustReport(fixture.ada, id)
	}

	if _, err := fixture.svc.DeleteMessage(fixture.bea, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: byAuthor})); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.DeleteMessage(fixture.dee, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: byModerator})); err != nil {
		t.Fatal(err)
	}
	if open := fixture.list(fixture.owner, false); len(open) != 2 {
		t.Fatalf("open cases after two deletes = %d, want 2", len(open))
	}
	// Delete thread takes the root and the reply, and both cases.
	if _, err := fixture.svc.DeleteThread(fixture.owner, connect.NewRequest(&chatv1.DeleteThreadRequest{MessageId: root})); err != nil {
		t.Fatal(err)
	}
	if open := fixture.list(fixture.owner, false); len(open) != 0 {
		t.Fatalf("open cases after the thread went = %d, want 0", len(open))
	}

	closedBy := map[string]string{}
	for _, report := range fixture.list(fixture.owner, true) {
		if report.Status != chatv1.MessageReportStatus_MESSAGE_REPORT_STATUS_REMOVED || report.ClosedAt == nil {
			t.Errorf("case %q closed as %v at %v", report.SnapshotText, report.Status, report.ClosedAt)
		}
		closedBy[report.SnapshotText] = report.ClosedBy.GetId()
	}
	want := map[string]string{
		"regretted":     authctx.UserID(fixture.bea),
		"caught":        authctx.UserID(fixture.dee),
		"a thread":      authctx.UserID(fixture.owner),
		"a reply in it": authctx.UserID(fixture.owner),
	}
	for text, person := range want {
		if closedBy[text] != person {
			t.Errorf("%q closed by %q, want %q", text, closedBy[text], person)
		}
	}
}

// The retention sweep's hard delete leaves the case, without its
// message; removing it then only closes the case.
func TestReportOutlivesASweptMessage(t *testing.T) {
	fixture := newReportsFixture(t)
	messageID := fixture.send(fixture.bea, "old news", "")
	fixture.mustReport(fixture.ada, messageID)
	if _, err := fixture.pool.Exec(context.Background(), `DELETE FROM messages WHERE id = $1`, messageID); err != nil {
		t.Fatal(err)
	}
	open := fixture.list(fixture.owner, false)
	if len(open) != 1 || open[0].MessageId != "" || open[0].SnapshotText != "old news" {
		t.Fatalf("after the sweep: %+v", open)
	}
	if err := fixture.resolve(fixture.owner, open[0].Id, remove); err != nil {
		t.Fatalf("remove: %v", err)
	}
	if closed := fixture.list(fixture.owner, true); len(closed) != 1 || closed[0].Status != chatv1.MessageReportStatus_MESSAGE_REPORT_STATUS_REMOVED {
		t.Errorf("closed cases: %+v", closed)
	}
}

// Two moderators removing at once: one deletion, and both get an answer.
func TestResolveMessageReportConcurrentRemoves(t *testing.T) {
	fixture := newReportsFixture(t)
	messageID := fixture.send(fixture.bea, "hello", "")
	fixture.mustReport(fixture.ada, messageID)
	reportID := fixture.list(fixture.owner, false)[0].Id
	sub := fixture.bus.Subscribe("space:" + fixture.spaceID)
	defer sub.Close()

	moderators := []context.Context{fixture.owner, fixture.dee}
	failures := make(chan error, len(moderators))
	var wait sync.WaitGroup
	for _, moderator := range moderators {
		wait.Add(1)
		go func() {
			defer wait.Done()
			failures <- fixture.resolve(moderator, reportID, remove)
		}()
	}
	wait.Wait()
	close(failures)
	for err := range failures {
		if err != nil {
			t.Errorf("remove: %v", err)
		}
	}
	var deletions []*realtimev1.MessageDeleted
	for len(sub.Events()) > 0 {
		if deleted := (<-sub.Events()).GetMessageDeleted(); deleted != nil {
			deletions = append(deletions, deleted)
		}
	}
	if len(deletions) != 1 {
		t.Errorf("the channel heard %d deletions, want 1", len(deletions))
	}
}

// Deleting an account removes the reports it filed; a case left with no
// filing still shows, with no reporter.
func TestDeletedAccountsFilingsGo(t *testing.T) {
	fixture := newReportsFixture(t)
	messageID := fixture.send(fixture.bea, "hello", "")
	fixture.mustReport(fixture.ada, messageID)
	if _, err := fixture.svc.RemovePerson(context.Background(), authctx.UserID(fixture.ada), ""); err != nil {
		t.Fatal(err)
	}
	open := fixture.list(fixture.owner, false)
	if len(open) != 1 || len(open[0].Filings) != 0 {
		t.Fatalf("after the reporter's account went: %+v", open)
	}
}
