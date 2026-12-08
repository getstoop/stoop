package chat_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/chat"
)

const day = 24 * time.Hour

// A closed case goes 90 days after it closed, with its filings; an open
// one is never swept.
func TestSweepReports(t *testing.T) {
	fixture := newReportsFixture(t)
	ctx := context.Background()
	dismissed := fixture.send(fixture.bea, "a bad joke", "")
	removed := fixture.send(fixture.bea, "something awful", "")
	waiting := fixture.send(fixture.bea, "buy my coins", "")
	for _, id := range []string{dismissed, removed, waiting} {
		fixture.mustReport(fixture.ada, id)
		fixture.mustReport(fixture.cal, id)
	}
	for _, report := range fixture.list(fixture.owner, false) {
		switch report.MessageId {
		case dismissed:
			if err := fixture.resolve(fixture.owner, report.Id, dismiss); err != nil {
				t.Fatal(err)
			}
		case removed:
			if err := fixture.resolve(fixture.owner, report.Id, remove); err != nil {
				t.Fatal(err)
			}
		}
	}
	filings := func() int {
		t.Helper()
		var count int
		if err := fixture.pool.QueryRow(ctx, `SELECT count(*) FROM message_report_filings`).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}

	if swept, err := fixture.svc.SweepReports(ctx, time.Now().Add(89*day)); err != nil || swept != (chat.SweptReports{}) {
		t.Fatalf("sweep at 89 days: %d %v, want nothing", swept, err)
	}
	if closed := fixture.list(fixture.owner, true); len(closed) != 2 || filings() != 6 {
		t.Fatalf("at 89 days: %d closed cases and %d filings, want 2 and 6", len(closed), filings())
	}

	swept, err := fixture.svc.SweepReports(ctx, time.Now().Add(91*day))
	if err != nil || swept.MessageReports != 2 {
		t.Fatalf("sweep at 91 days: %d %v, want 2", swept, err)
	}
	if closed := fixture.list(fixture.owner, true); len(closed) != 0 {
		t.Errorf("closed cases after the sweep = %d, want 0", len(closed))
	}
	open := fixture.list(fixture.owner, false)
	if len(open) != 1 || open[0].MessageId != waiting || len(open[0].Filings) != 2 {
		t.Errorf("open cases after the sweep: %+v", open)
	}
	if got := filings(); got != 2 {
		t.Errorf("filings after the sweep = %d, want the open case's 2", got)
	}

	// However long it waits, an open case stays.
	if swept, err := fixture.svc.SweepReports(ctx, time.Now().Add(3650*day)); err != nil || swept != (chat.SweptReports{}) {
		t.Errorf("sweep in ten years: %d %v, want nothing", swept, err)
	}
	if open := fixture.list(fixture.owner, false); len(open) != 1 {
		t.Errorf("open cases in ten years = %d, want 1", len(open))
	}
}

// When the retention sweep hard-deletes a reported message the case
// stays, open or closed, and its copy of the text and file names goes. A
// case whose message is kept keeps its copy.
func TestRetentionBlanksAReportsCopy(t *testing.T) {
	fixture := newReportsFixture(t)
	ctx := context.Background()
	fixture.svc.UseFiles(&dbFiles{pool: fixture.pool})
	photo := newFile(t, fixture.pool, fixture.bea, fixture.spaceID, "attachment", "porch.jpg")
	sent, err := fixture.svc.SendMessage(fixture.bea, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: fixture.channelID, Content: "look at this", AttachmentIds: []string{photo},
	}))
	if err != nil {
		t.Fatal(err)
	}
	withFile := sent.Msg.Message.Id
	closedFirst := fixture.send(fixture.bea, "a bad joke", "")
	root := fixture.send(fixture.bea, "a root", "")
	reply := fixture.send(fixture.cal, "a rude reply", root)
	pinned := fixture.send(fixture.bea, "the rules, rudely", "")
	if _, err := fixture.svc.SetMessagePinned(fixture.owner, connect.NewRequest(&chatv1.SetMessagePinnedRequest{MessageId: pinned, Pinned: true})); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{withFile, closedFirst, reply, pinned} {
		fixture.mustReport(fixture.ada, id)
	}
	for _, report := range fixture.list(fixture.owner, false) {
		if report.MessageId == withFile && (report.SnapshotText != "look at this" || len(report.SnapshotFiles) != 1 || report.SnapshotFiles[0] != "porch.jpg") {
			t.Fatalf("the copy before the sweep: %+v", report)
		}
		if report.MessageId == closedFirst {
			if err := fixture.resolve(fixture.owner, report.Id, dismiss); err != nil {
				t.Fatal(err)
			}
		}
	}

	fixture.svc.UseInstancePolicy(retentionPolicy(30))
	// Nothing is old enough yet: every copy stays.
	if _, err := fixture.svc.SweepMessages(ctx, time.Now()); err != nil {
		t.Fatal(err)
	}
	for _, report := range append(fixture.list(fixture.owner, false), fixture.list(fixture.owner, true)...) {
		if report.SnapshotText == "" {
			t.Fatalf("a copy went before its message: %+v", report)
		}
	}

	if _, err := fixture.svc.SweepMessages(ctx, time.Now().Add(31*day)); err != nil {
		t.Fatal(err)
	}
	open := fixture.list(fixture.owner, false)
	if len(open) != 3 {
		t.Fatalf("open cases after the sweep = %d, want 3", len(open))
	}
	blank := 0
	for _, report := range open {
		if report.MessageId == pinned {
			if report.SnapshotText != "the rules, rudely" {
				t.Errorf("the case of a kept message lost its copy: %+v", report)
			}
			continue
		}
		blank++
		if report.SnapshotText != "" || len(report.SnapshotFiles) != 0 || report.MessageId != "" || report.CurrentText != nil {
			t.Errorf("the case of a swept message kept something: %+v", report)
		}
		if report.Status != chatv1.MessageReportStatus_MESSAGE_REPORT_STATUS_OPEN || len(report.Filings) != 1 ||
			report.Author == nil || report.MessageSentAt == nil {
			t.Errorf("the case of a swept message lost more than its copy: %+v", report)
		}
	}
	if blank != 2 {
		t.Errorf("open cases blanked = %d, want the message with a file and the reply", blank)
	}
	closed := fixture.list(fixture.owner, true)
	if len(closed) != 1 || closed[0].SnapshotText != "" || closed[0].Status != chatv1.MessageReportStatus_MESSAGE_REPORT_STATUS_DISMISSED {
		t.Errorf("the closed case after the sweep: %+v", closed)
	}
}
