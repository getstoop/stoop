package chat_test

import (
	"context"
	"strings"
	"sync"
	"testing"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/events"
)

// reportsFixture is a space owned by the owner, with dee an admin and
// ada, bea and cal members, posting in its default channel.
type reportsFixture struct {
	t                         *testing.T
	pool                      *pgxpool.Pool
	bus                       *events.InProcBus
	svc                       *chat.Service
	owner, dee, ada, bea, cal context.Context
	spaceID, channelID        string
}

func newReportsFixture(t *testing.T) *reportsFixture {
	t.Helper()
	pool, bus, svc := newTestService(t)
	fixture := &reportsFixture{
		t: t, pool: pool, bus: bus, svc: svc,
		owner: newUser(t, pool, "owner", authctx.RoleMember),
		dee:   newUser(t, pool, "dee", authctx.RoleMember),
		ada:   newUser(t, pool, "ada", authctx.RoleMember),
		bea:   newUser(t, pool, "bea", authctx.RoleMember),
		cal:   newUser(t, pool, "cal", authctx.RoleMember),
	}
	space, err := svc.CreateSpace(fixture.owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	fixture.spaceID, fixture.channelID = space.Msg.Space.Id, space.Msg.DefaultChannel.Id
	joinSpace(t, svc, fixture.owner, fixture.spaceID, fixture.dee, fixture.ada, fixture.bea, fixture.cal)
	if _, err := svc.SetMemberRole(fixture.owner, connect.NewRequest(&chatv1.SetMemberRoleRequest{
		SpaceId: fixture.spaceID, UserId: authctx.UserID(fixture.dee), Role: chatv1.SpaceRole_SPACE_ROLE_ADMIN,
	})); err != nil {
		t.Fatal(err)
	}
	return fixture
}

func (f *reportsFixture) send(person context.Context, content, threadRootID string) string {
	f.t.Helper()
	res, err := f.svc.SendMessage(person, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: f.channelID, Content: content, ThreadRootId: threadRootID,
	}))
	if err != nil {
		f.t.Fatalf("send %q: %v", content, err)
	}
	return res.Msg.Message.Id
}

func (f *reportsFixture) report(person context.Context, messageID string, reason chatv1.ReportReason, note string) error {
	_, err := f.svc.ReportMessage(person, connect.NewRequest(&chatv1.ReportMessageRequest{
		MessageId: messageID, Reason: reason, Note: note,
	}))
	return err
}

// mustReport reports a message as spam and fails the test when refused.
func (f *reportsFixture) mustReport(person context.Context, messageID string) {
	f.t.Helper()
	if err := f.report(person, messageID, chatv1.ReportReason_REPORT_REASON_SPAM, ""); err != nil {
		f.t.Fatalf("report: %v", err)
	}
}

func (f *reportsFixture) list(person context.Context, closed bool) []*chatv1.MessageReport {
	f.t.Helper()
	res, err := f.svc.ListMessageReports(person, connect.NewRequest(&chatv1.ListMessageReportsRequest{
		SpaceId: f.spaceID, Closed: closed,
	}))
	if err != nil {
		f.t.Fatalf("list reports: %v", err)
	}
	return res.Msg.Reports
}

func (f *reportsFixture) resolve(person context.Context, reportID string, outcome chatv1.MessageReportOutcome) error {
	_, err := f.svc.ResolveMessageReport(person, connect.NewRequest(&chatv1.ResolveMessageReportRequest{
		ReportId: reportID, Outcome: outcome,
	}))
	return err
}

// shown reports whether a message still shows in the channel.
func (f *reportsFixture) shown(messageID string) bool {
	f.t.Helper()
	page, err := f.svc.ListMessages(f.owner, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: f.channelID}))
	if err != nil {
		f.t.Fatal(err)
	}
	for _, message := range page.Msg.Messages {
		if message.Id == messageID && !message.Deleted {
			return true
		}
	}
	return false
}

const (
	remove  = chatv1.MessageReportOutcome_MESSAGE_REPORT_OUTCOME_REMOVE
	dismiss = chatv1.MessageReportOutcome_MESSAGE_REPORT_OUTCOME_DISMISS
)

// A report opens a case with a copy of the message; the same person
// reporting again changes nothing, and a second person joins the case.
func TestReportMessageOpensOneCase(t *testing.T) {
	fixture := newReportsFixture(t)
	messageID := fixture.send(fixture.bea, "buy my **coins**", "")

	if err := fixture.report(fixture.ada, messageID, chatv1.ReportReason_REPORT_REASON_SPAM, "  third time today \r\n"); err != nil {
		t.Fatalf("report: %v", err)
	}
	// Again, with another reason: the first filing stands.
	if err := fixture.report(fixture.ada, messageID, chatv1.ReportReason_REPORT_REASON_OTHER, "changed my mind"); err != nil {
		t.Fatalf("second report by the same person: %v", err)
	}
	if err := fixture.report(fixture.cal, messageID, chatv1.ReportReason_REPORT_REASON_HARASSMENT, ""); err != nil {
		t.Fatalf("report by a second person: %v", err)
	}

	reports := fixture.list(fixture.owner, false)
	if len(reports) != 1 {
		t.Fatalf("open cases = %d, want 1", len(reports))
	}
	report := reports[0]
	if report.SnapshotText != "buy my **coins**" || report.MessageId != messageID || report.ChannelId != fixture.channelID {
		t.Errorf("case: %+v", report)
	}
	if report.ChannelName != "general" || report.SpaceId != fixture.spaceID {
		t.Errorf("channel %q in space %q", report.ChannelName, report.SpaceId)
	}
	if report.Author.GetId() != authctx.UserID(fixture.bea) || report.Author.GetUsername() != "bea" {
		t.Errorf("author: %+v", report.Author)
	}
	if report.Status != chatv1.MessageReportStatus_MESSAGE_REPORT_STATUS_OPEN || report.ClosedBy != nil || report.ClosedAt != nil {
		t.Errorf("an open case reads status %v, closed by %v at %v", report.Status, report.ClosedBy, report.ClosedAt)
	}
	if report.MessageSentAt == nil || report.CreatedAt == nil || report.CurrentText != nil {
		t.Errorf("times %v %v, current text %v", report.MessageSentAt, report.CreatedAt, report.CurrentText)
	}
	if len(report.Filings) != 2 {
		t.Fatalf("filings = %d, want 2", len(report.Filings))
	}
	first, second := report.Filings[0], report.Filings[1]
	if first.Reporter.GetId() != authctx.UserID(fixture.ada) || first.Reason != chatv1.ReportReason_REPORT_REASON_SPAM ||
		first.Note != "third time today" || first.CreatedAt == nil {
		t.Errorf("first filing: %+v", first)
	}
	if second.Reporter.GetId() != authctx.UserID(fixture.cal) || second.Reason != chatv1.ReportReason_REPORT_REASON_HARASSMENT || second.Note != "" {
		t.Errorf("second filing: %+v", second)
	}
}

func TestReportMessageRefusals(t *testing.T) {
	fixture := newReportsFixture(t)
	svc := fixture.svc
	spam := chatv1.ReportReason_REPORT_REASON_SPAM
	messageID := fixture.send(fixture.bea, "hello", "")

	// The reason is one of the list, and the note has a length.
	if err := fixture.report(fixture.ada, messageID, chatv1.ReportReason_REPORT_REASON_UNSPECIFIED, ""); code(err) != connect.CodeInvalidArgument {
		t.Errorf("no reason: %v", err)
	}
	if err := fixture.report(fixture.ada, messageID, chatv1.ReportReason(42), ""); code(err) != connect.CodeInvalidArgument {
		t.Errorf("unknown reason: %v", err)
	}
	if err := fixture.report(fixture.ada, messageID, spam, strings.Repeat("é", 501)); code(err) != connect.CodeInvalidArgument {
		t.Errorf("long note: %v", err)
	}
	if err := fixture.report(fixture.ada, messageID, spam, strings.Repeat("é", 500)); err != nil {
		t.Errorf("a 500-character note: %v", err)
	}

	// Your own message.
	if err := fixture.report(fixture.bea, messageID, spam, ""); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("own message: %v", err)
	}

	// Someone outside the space.
	outsider := newUser(t, fixture.pool, "outsider", authctx.RoleMember)
	if err := fixture.report(outsider, messageID, spam, ""); code(err) != connect.CodePermissionDenied {
		t.Errorf("outsider: %v", err)
	}

	// A direct message.
	opened, err := svc.OpenDirectMessage(fixture.ada, connect.NewRequest(&chatv1.OpenDirectMessageRequest{
		UserIds: []string{authctx.UserID(fixture.bea)},
	}))
	if err != nil {
		t.Fatal(err)
	}
	direct, err := svc.SendMessage(fixture.bea, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: opened.Msg.DirectMessage.Channel.Id, Content: "psst",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := fixture.report(fixture.ada, direct.Msg.Message.Id, spam, ""); code(err) != connect.CodeInvalidArgument {
		t.Errorf("direct message: %v", err)
	}

	// A system row: the record of a topic change.
	topic := "porch rules"
	if _, err := svc.UpdateChannel(fixture.owner, connect.NewRequest(&chatv1.UpdateChannelRequest{
		ChannelId: fixture.channelID, Topic: &topic,
	})); err != nil {
		t.Fatal(err)
	}
	page, err := svc.ListMessages(fixture.ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: fixture.channelID}))
	if err != nil {
		t.Fatal(err)
	}
	var systemRow string
	for _, message := range page.Msg.Messages {
		if message.Event != nil {
			systemRow = message.Id
		}
	}
	if systemRow == "" {
		t.Fatal("the topic change recorded no row")
	}
	if err := fixture.report(fixture.ada, systemRow, spam, ""); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("system row: %v", err)
	}

	// A poll is a message someone wrote.
	poll, err := svc.CreatePoll(fixture.bea, connect.NewRequest(&chatv1.CreatePollRequest{
		ChannelId: fixture.channelID, Question: "Who is worst?", Options: []string{"ada", "cal"},
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := fixture.report(fixture.ada, poll.Msg.Message.Id, spam, ""); err != nil {
		t.Errorf("poll: %v", err)
	}

	// A deleted message: gone, or a placeholder over its thread.
	gone := fixture.send(fixture.bea, "never mind", "")
	root := fixture.send(fixture.bea, "a root", "")
	fixture.send(fixture.cal, "a reply", root)
	for _, id := range []string{gone, root} {
		if _, err := svc.DeleteMessage(fixture.bea, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: id})); err != nil {
			t.Fatal(err)
		}
	}
	if err := fixture.report(fixture.ada, gone, spam, ""); code(err) != connect.CodeNotFound {
		t.Errorf("deleted message: %v", err)
	}
	if err := fixture.report(fixture.ada, root, spam, ""); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("placeholder: %v", err)
	}

	// Only the two that went through opened a case.
	if open := fixture.list(fixture.owner, false); len(open) != 2 {
		t.Errorf("open cases = %d, want 2", len(open))
	}
}

// hourly lets a set number of reports through, as the limiter does.
type hourly struct {
	lock sync.Mutex
	left map[string]int
}

func (h *hourly) Allow(_ context.Context, key string) (bool, error) {
	h.lock.Lock()
	defer h.lock.Unlock()
	if h.left[key] == 0 {
		return false, nil
	}
	h.left[key]--
	return true, nil
}

func TestReportMessageIsRateLimitedPerPerson(t *testing.T) {
	fixture := newReportsFixture(t)
	adaID := authctx.UserID(fixture.ada)
	limiter := &hourly{left: map[string]int{adaID: 2, authctx.UserID(fixture.cal): 1}}
	fixture.svc.UseReportThrottle(limiter)
	first, second, third := fixture.send(fixture.bea, "one", ""), fixture.send(fixture.bea, "two", ""), fixture.send(fixture.bea, "three", "")

	fixture.mustReport(fixture.ada, first)
	// A refused report costs nothing.
	if err := fixture.report(fixture.ada, fixture.send(fixture.ada, "mine", ""), chatv1.ReportReason_REPORT_REASON_SPAM, ""); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("own message: %v", err)
	}
	fixture.mustReport(fixture.ada, second)
	err := fixture.report(fixture.ada, third, chatv1.ReportReason_REPORT_REASON_SPAM, "")
	if code(err) != connect.CodeResourceExhausted {
		t.Fatalf("third report: %v", err)
	}
	// The limit is each person's own.
	fixture.mustReport(fixture.cal, third)
	if open := fixture.list(fixture.owner, false); len(open) != 3 {
		t.Errorf("open cases = %d, want 3", len(open))
	}
}

// Two people reporting one message at the same moment make one case
// with two filings.
func TestReportMessageConcurrentReportsShareACase(t *testing.T) {
	fixture := newReportsFixture(t)
	messageID := fixture.send(fixture.bea, "hello", "")
	reporters := []context.Context{fixture.ada, fixture.cal, fixture.dee, fixture.owner}
	failures := make(chan error, len(reporters))
	var wait sync.WaitGroup
	for _, reporter := range reporters {
		wait.Add(1)
		go func() {
			defer wait.Done()
			failures <- fixture.report(reporter, messageID, chatv1.ReportReason_REPORT_REASON_SPAM, "")
		}()
	}
	wait.Wait()
	close(failures)
	for err := range failures {
		if err != nil {
			t.Errorf("report: %v", err)
		}
	}
	var cases, filings int
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT (SELECT count(*) FROM message_reports), (SELECT count(*) FROM message_report_filings)`).Scan(&cases, &filings); err != nil {
		t.Fatal(err)
	}
	if cases != 1 || filings != len(reporters) {
		t.Errorf("%d cases with %d filings, want 1 with %d", cases, filings, len(reporters))
	}
}

// Moderators list a space's cases; nobody else does, and nobody is shown
// a case about their own message.
func TestListMessageReports(t *testing.T) {
	fixture := newReportsFixture(t)
	byBea := fixture.send(fixture.bea, "from bea", "")
	byDee := fixture.send(fixture.dee, "from dee, an admin", "")
	later := fixture.send(fixture.bea, "bea again", "")
	fixture.mustReport(fixture.ada, byBea)
	fixture.mustReport(fixture.ada, byDee)
	fixture.mustReport(fixture.ada, later)

	// A member, the reporter included, may not list.
	for _, person := range []context.Context{fixture.ada, fixture.bea} {
		_, err := fixture.svc.ListMessageReports(person, connect.NewRequest(&chatv1.ListMessageReportsRequest{SpaceId: fixture.spaceID}))
		if code(err) != connect.CodePermissionDenied {
			t.Errorf("a member listing: %v", err)
		}
	}

	// Newest first for the owner; dee is not shown the case about her own.
	ownerSees := fixture.list(fixture.owner, false)
	if len(ownerSees) != 3 || ownerSees[0].MessageId != later || ownerSees[1].MessageId != byDee || ownerSees[2].MessageId != byBea {
		t.Fatalf("the owner sees %d cases: %+v", len(ownerSees), ownerSees)
	}
	deeSees := fixture.list(fixture.dee, false)
	if len(deeSees) != 2 || deeSees[0].MessageId != later || deeSees[1].MessageId != byBea {
		t.Fatalf("dee sees %d cases: %+v", len(deeSees), deeSees)
	}

	// Paged by id.
	page, err := fixture.svc.ListMessageReports(fixture.owner, connect.NewRequest(&chatv1.ListMessageReportsRequest{
		SpaceId: fixture.spaceID, Limit: 2,
	}))
	if err != nil || len(page.Msg.Reports) != 2 {
		t.Fatalf("first page: %v, %d cases", err, len(page.Msg.Reports))
	}
	rest, err := fixture.svc.ListMessageReports(fixture.owner, connect.NewRequest(&chatv1.ListMessageReportsRequest{
		SpaceId: fixture.spaceID, Limit: 2, BeforeId: page.Msg.Reports[1].Id,
	}))
	if err != nil || len(rest.Msg.Reports) != 1 || rest.Msg.Reports[0].MessageId != byBea {
		t.Fatalf("second page: %v, %+v", err, rest.Msg.Reports)
	}

	// An edit after the report: the copy stays, and the text now rides
	// beside it.
	if _, err := fixture.svc.EditMessage(fixture.bea, connect.NewRequest(&chatv1.EditMessageRequest{
		MessageId: byBea, Content: "nothing to see",
	})); err != nil {
		t.Fatal(err)
	}
	edited := fixture.list(fixture.owner, false)[2]
	if edited.SnapshotText != "from bea" || edited.GetCurrentText() != "nothing to see" || edited.CurrentText == nil {
		t.Errorf("after an edit: copy %q, now %v", edited.SnapshotText, edited.CurrentText)
	}

	// Nothing is closed yet.
	if closed := fixture.list(fixture.owner, true); len(closed) != 0 {
		t.Errorf("closed cases = %d, want 0", len(closed))
	}
}

// The copy holds the names of the message's files.
func TestReportMessageCopiesFileNames(t *testing.T) {
	fixture := newReportsFixture(t)
	fixture.svc.UseFiles(&dbFiles{pool: fixture.pool})
	flyer := newFile(t, fixture.pool, fixture.bea, fixture.spaceID, "attachment", "flyer.pdf")
	photo := newFile(t, fixture.pool, fixture.bea, fixture.spaceID, "attachment", "photo.png")
	sent, err := fixture.svc.SendMessage(fixture.bea, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: fixture.channelID, AttachmentIds: []string{flyer, photo},
	}))
	if err != nil {
		t.Fatal(err)
	}
	fixture.mustReport(fixture.ada, sent.Msg.Message.Id)
	report := fixture.list(fixture.owner, false)[0]
	if report.SnapshotText != "" || len(report.SnapshotFiles) != 2 || report.SnapshotFiles[0] != "flyer.pdf" || report.SnapshotFiles[1] != "photo.png" {
		t.Errorf("copy: text %q, files %v", report.SnapshotText, report.SnapshotFiles)
	}
}

// A report shows one message of a private channel to a moderator who is
// not in it: the copy, no way in, and the power to remove it.
func TestReportsInAPrivateChannel(t *testing.T) {
	fixture := newPrivateFixture(t)
	svc := fixture.svc
	fixture.add(t, fixture.cal)
	dee := newUser(t, fixture.pool, "dee", authctx.RoleMember)
	joinSpace(t, svc, fixture.owner, fixture.spaceID, dee)
	messageID := fixture.send(t, fixture.bea, "the plan is off", "")
	spam := chatv1.ReportReason_REPORT_REASON_SPAM

	// Someone in the space but not the channel can't report it: to them
	// the channel is not there.
	_, err := svc.ReportMessage(dee, connect.NewRequest(&chatv1.ReportMessageRequest{MessageId: messageID, Reason: spam}))
	if code(err) != connect.CodeNotFound {
		t.Fatalf("a report from outside the channel: %v", err)
	}
	// Someone in it can.
	if _, err := svc.ReportMessage(fixture.cal, connect.NewRequest(&chatv1.ReportMessageRequest{MessageId: messageID, Reason: spam})); err != nil {
		t.Fatalf("a report from inside the channel: %v", err)
	}

	// The owner is not in the channel and still reads nothing in it.
	if _, err := svc.ListMessages(fixture.owner, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: fixture.secretID})); code(err) != connect.CodeNotFound {
		t.Fatalf("the owner reads the channel: %v", err)
	}
	list, err := svc.ListMessageReports(fixture.owner, connect.NewRequest(&chatv1.ListMessageReportsRequest{SpaceId: fixture.spaceID}))
	if err != nil || len(list.Msg.Reports) != 1 {
		t.Fatalf("the owner's list: %v, %d cases", err, len(list.Msg.Reports))
	}
	report := list.Msg.Reports[0]
	if report.SnapshotText != "the plan is off" || report.ChannelName != "secret" || report.Author.GetUsername() != "bea" {
		t.Errorf("the copy: %+v", report)
	}
	if report.MessageId != "" {
		t.Errorf("a moderator outside the channel is handed message id %q", report.MessageId)
	}
	// An edit since: the new text is for the people in the channel.
	if _, err := svc.EditMessage(fixture.bea, connect.NewRequest(&chatv1.EditMessageRequest{MessageId: messageID, Content: "the plan is back on"})); err != nil {
		t.Fatal(err)
	}
	list, err = svc.ListMessageReports(fixture.owner, connect.NewRequest(&chatv1.ListMessageReportsRequest{SpaceId: fixture.spaceID}))
	if err != nil || len(list.Msg.Reports) != 1 {
		t.Fatalf("the owner's list after an edit: %v", err)
	}
	if outside := list.Msg.Reports[0]; outside.CurrentText != nil || outside.SnapshotText != "the plan is off" {
		t.Errorf("a moderator outside the channel is handed the edit: %+v", outside)
	}
	fixture.add(t, fixture.owner)
	list, err = svc.ListMessageReports(fixture.owner, connect.NewRequest(&chatv1.ListMessageReportsRequest{SpaceId: fixture.spaceID}))
	if err != nil || len(list.Msg.Reports) != 1 {
		t.Fatalf("the owner's list from inside: %v", err)
	}
	if inside := list.Msg.Reports[0]; inside.GetCurrentText() != "the plan is back on" || inside.MessageId != messageID {
		t.Errorf("a moderator in the channel: %+v", inside)
	}
	fixture.remove(t, fixture.owner)

	// Deleting from the channel keeps its rule; removing through the
	// report does not need the moderator in the channel.
	if _, err := svc.DeleteMessage(fixture.owner, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: messageID})); code(err) != connect.CodeNotFound {
		t.Fatalf("a delete from outside the channel: %v", err)
	}
	if _, err := svc.ResolveMessageReport(fixture.owner, connect.NewRequest(&chatv1.ResolveMessageReportRequest{
		ReportId: report.Id, Outcome: remove,
	})); err != nil {
		t.Fatalf("remove through the report: %v", err)
	}
	page, err := svc.ListMessages(fixture.bea, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: fixture.secretID}))
	if err != nil {
		t.Fatal(err)
	}
	for _, message := range page.Msg.Messages {
		if message.Id == messageID {
			t.Errorf("the removed message still shows in the channel")
		}
	}
}
