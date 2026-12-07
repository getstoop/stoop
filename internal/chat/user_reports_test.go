package chat_test

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/events"
)

// dbAccounts stands in for auth behind chat's ports for reports of a
// person: the active admins straight from the table, and a deactivation
// that refuses the owner as auth's does. The real port, with every one
// of auth's refusals, is tested end to end (internal/app).
type dbAccounts struct{ pool *pgxpool.Pool }

func (a dbAccounts) ActiveAdminIDs(ctx context.Context) ([]string, error) {
	rows, err := a.pool.Query(ctx,
		`SELECT id FROM users WHERE role = 'admin' AND kind = 'person' AND deactivated_at IS NULL ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (a dbAccounts) DeactivateAccount(ctx context.Context, userID string) error {
	var owner bool
	if err := a.pool.QueryRow(ctx, `SELECT is_owner FROM users WHERE id = $1`, userID).Scan(&owner); err != nil {
		return err
	}
	if owner {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("that's the server owner"))
	}
	_, err := a.pool.Exec(ctx, `UPDATE users SET deactivated_at = COALESCE(deactivated_at, now()) WHERE id = $1`, userID)
	return err
}

// countedAccounts is dbAccounts counting the deactivations asked of it,
// each of which revokes credentials on the real port.
type countedAccounts struct {
	dbAccounts
	lock  *sync.Mutex
	asked map[string]int
}

func (a countedAccounts) DeactivateAccount(ctx context.Context, userID string) error {
	a.lock.Lock()
	a.asked[userID]++
	a.lock.Unlock()
	return a.dbAccounts.DeactivateAccount(ctx, userID)
}

// userReportsFixture is a server owned by the owner, with dee a second
// admin and ada, bea and cal members.
type userReportsFixture struct {
	t                         *testing.T
	pool                      *pgxpool.Pool
	bus                       *events.InProcBus
	svc                       *chat.Service
	owner, dee, ada, bea, cal context.Context
}

func newUserReportsFixture(t *testing.T) *userReportsFixture {
	t.Helper()
	pool, bus, svc := newTestService(t)
	svc.UseUserReportPorts(dbAccounts{pool}, dbAccounts{pool})
	fixture := &userReportsFixture{
		t: t, pool: pool, bus: bus, svc: svc,
		owner: newUser(t, pool, "owner", authctx.RoleAdmin),
		dee:   newUser(t, pool, "dee", authctx.RoleAdmin),
		ada:   newUser(t, pool, "ada", authctx.RoleMember),
		bea:   newUser(t, pool, "bea", authctx.RoleMember),
		cal:   newUser(t, pool, "cal", authctx.RoleMember),
	}
	fixture.exec(`UPDATE users SET is_owner = true WHERE id = $1`, authctx.UserID(fixture.owner))
	return fixture
}

func (f *userReportsFixture) exec(sql string, args ...any) {
	f.t.Helper()
	if _, err := f.pool.Exec(context.Background(), sql, args...); err != nil {
		f.t.Fatal(err)
	}
}

func (f *userReportsFixture) report(person context.Context, subjectID string, reason chatv1.ReportReason, note string) error {
	_, err := f.svc.ReportUser(person, connect.NewRequest(&chatv1.ReportUserRequest{
		UserId: subjectID, Reason: reason, Note: note,
	}))
	return err
}

// mustReport reports a person for harassment and fails the test when
// refused.
func (f *userReportsFixture) mustReport(person, subject context.Context) {
	f.t.Helper()
	if err := f.report(person, authctx.UserID(subject), chatv1.ReportReason_REPORT_REASON_HARASSMENT, ""); err != nil {
		f.t.Fatalf("report: %v", err)
	}
}

func (f *userReportsFixture) list(person context.Context, closed bool) []*chatv1.UserReport {
	f.t.Helper()
	res, err := f.svc.ListUserReports(person, connect.NewRequest(&chatv1.ListUserReportsRequest{Closed: closed}))
	if err != nil {
		f.t.Fatalf("list reports: %v", err)
	}
	return res.Msg.Reports
}

func (f *userReportsFixture) resolve(person context.Context, reportID string, outcome chatv1.UserReportOutcome) error {
	_, err := f.svc.ResolveUserReport(person, connect.NewRequest(&chatv1.ResolveUserReportRequest{
		ReportId: reportID, Outcome: outcome,
	}))
	return err
}

// only is the one open case, which must be about subject.
func (f *userReportsFixture) only(viewer, subject context.Context) *chatv1.UserReport {
	f.t.Helper()
	open := f.list(viewer, false)
	if len(open) != 1 || open[0].Subject.GetId() != authctx.UserID(subject) {
		f.t.Fatalf("open cases: %+v", open)
	}
	return open[0]
}

// about is the open case about subject among others.
func (f *userReportsFixture) about(viewer, subject context.Context) *chatv1.UserReport {
	f.t.Helper()
	for _, report := range f.list(viewer, false) {
		if report.Subject.GetId() == authctx.UserID(subject) {
			return report
		}
	}
	f.t.Fatalf("no open case about %s", authctx.UserID(subject))
	return nil
}

func (f *userReportsFixture) count(sql string, args ...any) int {
	f.t.Helper()
	var counted int
	if err := f.pool.QueryRow(context.Background(), sql, args...).Scan(&counted); err != nil {
		f.t.Fatal(err)
	}
	return counted
}

const (
	deactivate    = chatv1.UserReportOutcome_USER_REPORT_OUTCOME_DEACTIVATE
	dismissPerson = chatv1.UserReportOutcome_USER_REPORT_OUTCOME_DISMISS
)

// A report opens a case; the same person reporting again changes
// nothing, and a second person joins the case.
func TestReportUserOpensOneCase(t *testing.T) {
	fixture := newUserReportsFixture(t)
	beaID := authctx.UserID(fixture.bea)

	if err := fixture.report(fixture.ada, beaID, chatv1.ReportReason_REPORT_REASON_HARASSMENT, "  rude in every channel \r\n"); err != nil {
		t.Fatalf("report: %v", err)
	}
	if err := fixture.report(fixture.ada, beaID, chatv1.ReportReason_REPORT_REASON_OTHER, "changed my mind"); err != nil {
		t.Fatalf("second report by the same person: %v", err)
	}
	if err := fixture.report(fixture.cal, beaID, chatv1.ReportReason_REPORT_REASON_SPAM, ""); err != nil {
		t.Fatalf("report by a second person: %v", err)
	}

	report := fixture.only(fixture.owner, fixture.bea)
	subject := report.Subject
	if subject.Username != "bea" || subject.Owner || subject.Admin || subject.Deactivated || subject.CreatedAt == nil {
		t.Errorf("subject: %+v", subject)
	}
	if report.Status != chatv1.UserReportStatus_USER_REPORT_STATUS_OPEN || report.ClosedBy != nil || report.ClosedAt != nil || report.CreatedAt == nil {
		t.Errorf("an open case reads %+v", report)
	}
	if len(report.Filings) != 2 {
		t.Fatalf("filings = %+v, want ada's and cal's", report.Filings)
	}
	first, second := report.Filings[0], report.Filings[1]
	if first.Reporter.GetUsername() != "ada" || first.Reason != chatv1.ReportReason_REPORT_REASON_HARASSMENT || first.Note != "rude in every channel" {
		t.Errorf("ada's filing: %+v", first)
	}
	if second.Reporter.GetUsername() != "cal" || second.Reason != chatv1.ReportReason_REPORT_REASON_SPAM || second.Note != "" {
		t.Errorf("cal's filing: %+v", second)
	}
	if n := fixture.count(`SELECT count(*) FROM user_reports`); n != 1 {
		t.Errorf("cases = %d, want 1", n)
	}
}

// What a report is refused for, and what it quietly accepts.
func TestReportUserRefusals(t *testing.T) {
	fixture := newUserReportsFixture(t)
	beaID := authctx.UserID(fixture.bea)
	spam := chatv1.ReportReason_REPORT_REASON_SPAM

	cases := []struct {
		name    string
		person  context.Context
		subject string
		reason  chatv1.ReportReason
		note    string
		want    connect.Code
	}{
		{"no reason", fixture.ada, beaID, chatv1.ReportReason_REPORT_REASON_UNSPECIFIED, "", connect.CodeInvalidArgument},
		{"an unknown reason", fixture.ada, beaID, chatv1.ReportReason(9), "", connect.CodeInvalidArgument},
		{"a NUL in the note", fixture.ada, beaID, spam, "a\x00b", connect.CodeInvalidArgument},
		{"yourself", fixture.ada, authctx.UserID(fixture.ada), spam, "", connect.CodeFailedPrecondition},
		{"nobody", fixture.ada, uuid.NewString(), spam, "", connect.CodeNotFound},
		{"not an id", fixture.ada, "bea", spam, "", connect.CodeNotFound},
	}
	for _, refusal := range cases {
		if err := fixture.report(refusal.person, refusal.subject, refusal.reason, refusal.note); code(err) != refusal.want {
			t.Errorf("%s: %v, want %v", refusal.name, err, refusal.want)
		}
	}
	long := ""
	for range 501 {
		long += "é"
	}
	if err := fixture.report(fixture.ada, beaID, spam, long); code(err) != connect.CodeInvalidArgument {
		t.Errorf("a 501-character note: %v", err)
	}

	// A bot is not reported, and does not report.
	botID := newBot(t, fixture.pool, "uptime")
	if err := fixture.report(fixture.ada, botID, spam, ""); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("reporting a bot: %v", err)
	}
	asBot := authctx.WithIdentity(context.Background(), authctx.Identity{
		UserID: botID, Role: authctx.RoleMember, Kind: authctx.KindBot,
		Credential: authctx.Credential{Kind: authctx.CredentialBotToken, Grants: []authctx.Action{authctx.PreferencesManage}},
	})
	if err := fixture.report(asBot, beaID, spam, ""); code(err) != connect.CodePermissionDenied {
		t.Errorf("a bot reporting: %v", err)
	}

	// A deleted account is not found, whether or not it is deactivated
	// as well.
	gone := newUser(t, fixture.pool, "gone", authctx.RoleMember)
	fixture.exec(`UPDATE users SET deleted_at = now(), deactivated_at = now() WHERE id = $1`, authctx.UserID(gone))
	if err := fixture.report(fixture.ada, authctx.UserID(gone), spam, ""); code(err) != connect.CodeNotFound {
		t.Errorf("reporting a deleted account: %v", err)
	}

	// A deactivated one is answered as any other, and nothing is written.
	off := newUser(t, fixture.pool, "off", authctx.RoleMember)
	fixture.exec(`UPDATE users SET deactivated_at = now() WHERE id = $1`, authctx.UserID(off))
	if err := fixture.report(fixture.ada, authctx.UserID(off), spam, ""); err != nil {
		t.Errorf("reporting a deactivated account: %v", err)
	}
	if n := fixture.count(`SELECT count(*) FROM user_reports`); n != 0 {
		t.Errorf("cases = %d after only refused and quiet reports, want 0", n)
	}
}

// Reports of people and of messages draw on one hourly allowance, and a
// refused report costs nothing.
func TestReportUserSharesTheRateLimit(t *testing.T) {
	fixture := newReportsFixture(t)
	fixture.svc.UseUserReportPorts(dbAccounts{fixture.pool}, dbAccounts{fixture.pool})
	adaID := authctx.UserID(fixture.ada)
	limiter := &hourly{left: map[string]int{adaID: 2}}
	fixture.svc.UseReportThrottle(limiter)
	reportUser := func(subject context.Context) error {
		_, err := fixture.svc.ReportUser(fixture.ada, connect.NewRequest(&chatv1.ReportUserRequest{
			UserId: authctx.UserID(subject), Reason: chatv1.ReportReason_REPORT_REASON_SPAM,
		}))
		return err
	}

	fixture.mustReport(fixture.ada, fixture.send(fixture.bea, "one", ""))
	if err := reportUser(fixture.ada); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("yourself: %v", err)
	}
	if err := reportUser(fixture.bea); err != nil {
		t.Fatalf("a person, the second report of the hour: %v", err)
	}
	err := reportUser(fixture.cal)
	if code(err) != connect.CodeResourceExhausted {
		t.Fatalf("a third report: %v", err)
	}
	var cerr *connect.Error
	if !errors.As(err, &cerr) || cerr.Meta().Get("Retry-After") != "360" {
		t.Errorf("Retry-After = %v", err)
	}
	if err := fixture.report(fixture.ada, fixture.send(fixture.bea, "two", ""), chatv1.ReportReason_REPORT_REASON_SPAM, ""); code(err) != connect.CodeResourceExhausted {
		t.Errorf("a message after the allowance went on people: %v", err)
	}
}

// Only server admins list and close, and never a case about themselves;
// an admin may close a case they filed.
func TestUserReportsWhoReviews(t *testing.T) {
	fixture := newUserReportsFixture(t)
	fixture.mustReport(fixture.ada, fixture.bea)
	fixture.mustReport(fixture.ada, fixture.dee)
	fixture.mustReport(fixture.dee, fixture.cal)

	// The owner sees all three, newest first; dee all but the one about
	// her.
	all := fixture.list(fixture.owner, false)
	if len(all) != 3 || all[0].Subject.GetUsername() != "cal" || all[2].Subject.GetUsername() != "bea" {
		t.Fatalf("the owner's queue: %+v", all)
	}
	if subject := all[1].Subject; subject.GetUsername() != "dee" || !subject.Admin || subject.Owner {
		t.Errorf("dee as a subject: %+v", subject)
	}
	deeSees := fixture.list(fixture.dee, false)
	if len(deeSees) != 2 {
		t.Fatalf("dee sees %+v", deeSees)
	}
	aboutDee := all[1].Id
	for _, report := range deeSees {
		if report.Id == aboutDee {
			t.Errorf("dee is shown the case about her")
		}
	}

	// A member can't list, and closing is not found for them, as it is
	// for dee on her own case and for an id that names nothing.
	if _, err := fixture.svc.ListUserReports(fixture.ada, connect.NewRequest(&chatv1.ListUserReportsRequest{})); code(err) != connect.CodePermissionDenied {
		t.Errorf("a member listing: %v", err)
	}
	for name, attempt := range map[string]struct {
		person context.Context
		id     string
	}{
		"a member":           {fixture.ada, all[2].Id},
		"dee on her own":     {fixture.dee, aboutDee},
		"an unknown case":    {fixture.owner, uuid.NewString()},
		"not an id":          {fixture.owner, "nope"},
		"the reporter of it": {fixture.ada, aboutDee},
	} {
		for _, outcome := range []chatv1.UserReportOutcome{deactivate, dismissPerson} {
			if err := fixture.resolve(attempt.person, attempt.id, outcome); code(err) != connect.CodeNotFound {
				t.Errorf("%s, %v: %v, want not found", name, outcome, err)
			}
		}
	}
	if err := fixture.resolve(fixture.owner, all[2].Id, chatv1.UserReportOutcome_USER_REPORT_OUTCOME_UNSPECIFIED); code(err) != connect.CodeInvalidArgument {
		t.Errorf("no outcome: %v", err)
	}
	if n := fixture.count(`SELECT count(*) FROM user_reports WHERE status = 1`); n != 3 {
		t.Fatalf("open cases = %d after refusals, want 3", n)
	}

	// Dee closes the case she filed herself.
	if err := fixture.resolve(fixture.dee, all[0].Id, dismissPerson); err != nil {
		t.Errorf("dee dismissing her own report: %v", err)
	}
	// A token that does not carry instance.users.manage closes nothing.
	narrow := authctx.WithIdentity(context.Background(), authctx.Identity{
		UserID: authctx.UserID(fixture.owner), Role: authctx.RoleAdmin,
		Credential: authctx.Credential{Kind: authctx.CredentialPersonalToken, Grants: []authctx.Action{authctx.PreferencesManage}},
	})
	if err := fixture.resolve(narrow, all[2].Id, dismissPerson); code(err) != connect.CodeNotFound {
		t.Errorf("a narrow token closing: %v", err)
	}
}

// Dismissing closes the case and leaves the account; closing a closed
// case changes nothing; a report after the close opens a new case.
func TestResolveUserReportDismiss(t *testing.T) {
	fixture := newUserReportsFixture(t)
	fixture.mustReport(fixture.ada, fixture.bea)
	first := fixture.only(fixture.owner, fixture.bea)

	if err := fixture.resolve(fixture.owner, first.Id, dismissPerson); err != nil {
		t.Fatal(err)
	}
	closed := fixture.list(fixture.owner, true)
	if len(closed) != 1 || closed[0].Status != chatv1.UserReportStatus_USER_REPORT_STATUS_DISMISSED ||
		closed[0].ClosedBy.GetUsername() != "owner" || closed[0].ClosedAt == nil || closed[0].Subject.Deactivated {
		t.Fatalf("closed: %+v", closed)
	}
	// Dismissed again by another admin: done, and nothing changes. A
	// stale deactivate is refused and deactivates no one.
	if err := fixture.resolve(fixture.dee, first.Id, dismissPerson); err != nil {
		t.Errorf("dismissing a dismissed case: %v", err)
	}
	if err := fixture.resolve(fixture.dee, first.Id, deactivate); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("deactivating through a dismissed case: %v, want failed precondition", err)
	}
	again := fixture.list(fixture.owner, true)
	if len(again) != 1 || again[0].Status != chatv1.UserReportStatus_USER_REPORT_STATUS_DISMISSED || again[0].ClosedBy.GetUsername() != "owner" {
		t.Errorf("after closing again: %+v", again)
	}
	if n := fixture.count(`SELECT count(*) FROM users WHERE id = $1 AND deactivated_at IS NULL`, authctx.UserID(fixture.bea)); n != 1 {
		t.Errorf("bea was deactivated by a closed case")
	}

	// The same reporter, after the close, opens a new case.
	fixture.mustReport(fixture.ada, fixture.bea)
	second := fixture.only(fixture.owner, fixture.bea)
	if second.Id == first.Id || len(second.Filings) != 1 || second.EarlierDismissedCount != 1 {
		t.Errorf("the new case: %+v", second)
	}
}

// Deactivating deactivates the account first; a refusal leaves the case
// open; an account deactivated elsewhere keeps its time and still goes
// through the port, which revokes what it holds.
func TestResolveUserReportDeactivate(t *testing.T) {
	fixture := newUserReportsFixture(t)
	accounts := countedAccounts{dbAccounts{fixture.pool}, &sync.Mutex{}, map[string]int{}}
	fixture.svc.UseUserReportPorts(accounts, accounts)
	fixture.mustReport(fixture.ada, fixture.bea)
	fixture.mustReport(fixture.ada, fixture.owner)
	fixture.mustReport(fixture.ada, fixture.cal)

	aboutBea := fixture.list(fixture.dee, false)
	if len(aboutBea) != 3 {
		t.Fatalf("dee's queue: %+v", aboutBea)
	}
	ids := map[string]string{}
	for _, report := range aboutBea {
		ids[report.Subject.Username] = report.Id
		if report.Subject.Username == "owner" && !report.Subject.Owner {
			t.Errorf("the owner as a subject: %+v", report.Subject)
		}
	}

	if err := fixture.resolve(fixture.dee, ids["bea"], deactivate); err != nil {
		t.Fatal(err)
	}
	if n := fixture.count(`SELECT count(*) FROM users WHERE id = $1 AND deactivated_at IS NOT NULL`, authctx.UserID(fixture.bea)); n != 1 {
		t.Errorf("bea is still active")
	}
	// The owner, on a stale card: deactivating again is done; dismissing
	// is refused, and bea stays deactivated with the case as it closed.
	if err := fixture.resolve(fixture.owner, ids["bea"], deactivate); err != nil {
		t.Errorf("deactivating through a deactivated case: %v", err)
	}
	if err := fixture.resolve(fixture.owner, ids["bea"], dismissPerson); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("dismissing a deactivated case: %v, want failed precondition", err)
	}
	if n := fixture.count(`SELECT count(*) FROM users WHERE id = $1 AND deactivated_at IS NOT NULL`, authctx.UserID(fixture.bea)); n != 1 {
		t.Errorf("bea was reactivated")
	}
	if n := fixture.count(`SELECT count(*) FROM user_reports WHERE id = $1 AND status = 2 AND closed_by = $2`, ids["bea"], authctx.UserID(fixture.dee)); n != 1 {
		t.Errorf("bea's case changed after it closed")
	}

	// The owner can't be deactivated: the refusal comes back and the case
	// stays open.
	if err := fixture.resolve(fixture.dee, ids["owner"], deactivate); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("deactivating the owner: %v", err)
	}

	// Cal is deactivated from the Accounts page while his case is open:
	// it stays open and says so, and deactivating through it keeps the
	// time he was deactivated.
	deactivatedAt := time.Now().Add(-time.Hour).Truncate(time.Microsecond)
	fixture.exec(`UPDATE users SET deactivated_at = $2 WHERE id = $1`, authctx.UserID(fixture.cal), deactivatedAt)
	open := fixture.list(fixture.dee, false)
	if len(open) != 2 {
		t.Fatalf("open after one close: %+v", open)
	}
	for _, report := range open {
		if report.Subject.Username == "cal" && !report.Subject.Deactivated {
			t.Errorf("cal's open case doesn't say he is deactivated")
		}
	}
	if err := fixture.resolve(fixture.dee, ids["cal"], deactivate); err != nil {
		t.Fatalf("deactivating someone deactivated already: %v", err)
	}
	var kept time.Time
	if err := fixture.pool.QueryRow(context.Background(), `SELECT deactivated_at FROM users WHERE id = $1`, authctx.UserID(fixture.cal)).Scan(&kept); err != nil {
		t.Fatal(err)
	}
	if !kept.Equal(deactivatedAt) {
		t.Errorf("cal's deactivation moved from %v to %v", deactivatedAt, kept)
	}
	// Each deactivation went through the port, cal's included, and so did
	// the owner's stale-card retry on bea's closed case: none.
	if accounts.asked[authctx.UserID(fixture.cal)] != 1 || accounts.asked[authctx.UserID(fixture.bea)] != 1 {
		t.Errorf("deactivations asked of auth: %v", accounts.asked)
	}

	closed := fixture.list(fixture.dee, true)
	if len(closed) != 2 {
		t.Fatalf("closed: %+v", closed)
	}
	for _, report := range closed {
		if report.Status != chatv1.UserReportStatus_USER_REPORT_STATUS_DEACTIVATED || report.ClosedBy.GetUsername() != "dee" || !report.Subject.Deactivated {
			t.Errorf("a deactivated case: %+v", report)
		}
	}
	if open := fixture.only(fixture.dee, fixture.owner); open.Status != chatv1.UserReportStatus_USER_REPORT_STATUS_OPEN {
		t.Errorf("the case about the owner: %+v", open)
	}
}

// Each case counts what came before about the same person in the last
// 90 days: their earlier cases by outcome, and the reports of their
// messages by where those stand.
func TestUserReportCounts(t *testing.T) {
	messages := newReportsFixture(t)
	fixture := &userReportsFixture{
		t: t, pool: messages.pool, bus: messages.bus, svc: messages.svc,
		owner: messages.owner, dee: messages.dee, ada: messages.ada, bea: messages.bea, cal: messages.cal,
	}
	// The space's owner is a server admin too.
	fixture.exec(`UPDATE users SET role = 'admin' WHERE id = $1`, authctx.UserID(fixture.owner))
	fixture.owner = authctx.WithIdentity(context.Background(), authctx.Identity{UserID: authctx.UserID(fixture.owner), Role: authctx.RoleAdmin})
	fixture.svc.UseUserReportPorts(dbAccounts{fixture.pool}, dbAccounts{fixture.pool})
	beaID := authctx.UserID(fixture.bea)

	// Bea's messages: one removed, two dismissed, one still open, and one
	// reported long ago, which does not count.
	sent := make([]string, 5)
	for index := range sent {
		sent[index] = messages.send(fixture.bea, "message", "")
		messages.mustReport(fixture.ada, sent[index])
	}
	for _, report := range messages.list(fixture.owner, false) {
		switch report.MessageId {
		case sent[0]:
			if err := messages.resolve(fixture.owner, report.Id, remove); err != nil {
				t.Fatal(err)
			}
		case sent[1], sent[2]:
			if err := messages.resolve(fixture.owner, report.Id, dismiss); err != nil {
				t.Fatal(err)
			}
		}
	}
	fixture.exec(`UPDATE message_reports SET created_at = now() - interval '91 days' WHERE message_id = $1`, sent[4])
	// Cal's message is not bea's.
	messages.mustReport(fixture.ada, messages.send(fixture.cal, "not bea", ""))

	// Bea's earlier cases: dismissed twice, deactivated once, and one
	// dismissed long ago.
	closeCase := func(outcome chatv1.UserReportOutcome) string {
		t.Helper()
		fixture.mustReport(fixture.ada, fixture.bea)
		id := fixture.only(fixture.owner, fixture.bea).Id
		if err := fixture.resolve(fixture.owner, id, outcome); err != nil {
			t.Fatal(err)
		}
		return id
	}
	old := closeCase(dismissPerson)
	fixture.exec(`UPDATE user_reports SET closed_at = now() - interval '91 days' WHERE id = $1`, old)
	closeCase(dismissPerson)
	closeCase(deactivate)
	fixture.exec(`UPDATE users SET deactivated_at = NULL WHERE id = $1`, beaID)
	closeCase(dismissPerson)
	fixture.mustReport(fixture.cal, fixture.bea)

	open := fixture.only(fixture.owner, fixture.bea)
	if open.EarlierDeactivatedCount != 1 || open.EarlierDismissedCount != 2 {
		t.Errorf("earlier cases: %d deactivated and %d dismissed, want 1 and 2", open.EarlierDeactivatedCount, open.EarlierDismissedCount)
	}
	if open.ReportedMessagesRemovedCount != 1 || open.ReportedMessagesDismissedCount != 2 || open.ReportedMessagesOpenCount != 1 {
		t.Errorf("reported messages: %d removed, %d dismissed, %d open, want 1, 2 and 1",
			open.ReportedMessagesRemovedCount, open.ReportedMessagesDismissedCount, open.ReportedMessagesOpenCount)
	}
	// A closed case counts only what closed before it opened.
	closed := fixture.list(fixture.owner, true)
	if len(closed) != 4 {
		t.Fatalf("closed cases: %d, want 4", len(closed))
	}
	newest, oldest := closed[0], closed[3]
	if newest.EarlierDeactivatedCount != 1 || newest.EarlierDismissedCount != 1 {
		t.Errorf("the newest closed case counts %d and %d, want 1 and 1", newest.EarlierDeactivatedCount, newest.EarlierDismissedCount)
	}
	if oldest.Id != old || oldest.EarlierDeactivatedCount != 0 || oldest.EarlierDismissedCount != 0 {
		t.Errorf("the oldest closed case: %+v", oldest)
	}
}

// userReportsChanged empties a subscription and counts its
// user_reports_changed events.
func userReportsChanged(t *testing.T, sub *events.Subscription) int {
	t.Helper()
	heard := 0
	for {
		select {
		case ev := <-sub.Events():
			if ev.GetUserReportsChanged() == nil {
				continue
			}
			if ev.EventId == "" {
				t.Errorf("user_reports_changed = %v", ev)
			}
			heard++
		default:
			return heard
		}
	}
}

// user_reports_changed goes to every active server admin but the person
// the case is about, when a case opens, gains a filing or closes.
func TestUserReportsChangedRecipients(t *testing.T) {
	fixture := newUserReportsFixture(t)
	retired := newUser(t, fixture.pool, "retired", authctx.RoleAdmin)
	fixture.exec(`UPDATE users SET deactivated_at = now() WHERE id = $1`, authctx.UserID(retired))
	people := map[string]context.Context{
		"owner": fixture.owner, "dee": fixture.dee, "ada": fixture.ada, "bea": fixture.bea, "cal": fixture.cal, "retired": retired,
	}
	subs := map[string]*events.Subscription{}
	for name, person := range people {
		sub := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(person)))
		t.Cleanup(sub.Close)
		subs[name] = sub
	}
	expect := func(after string, want map[string]int) {
		t.Helper()
		for name, sub := range subs {
			if got := userReportsChanged(t, sub); got != want[name] {
				t.Errorf("after %s: %s heard %d, want %d", after, name, got, want[name])
			}
		}
	}

	fixture.mustReport(fixture.ada, fixture.bea)
	expect("a case opened", map[string]int{"owner": 1, "dee": 1})
	fixture.mustReport(fixture.ada, fixture.bea)
	expect("a repeat", map[string]int{})
	fixture.mustReport(fixture.cal, fixture.bea)
	expect("a second filing", map[string]int{"owner": 1, "dee": 1})

	// About an admin: the admin is not told.
	fixture.mustReport(fixture.ada, fixture.dee)
	expect("a case about dee", map[string]int{"owner": 1})
	aboutDee := fixture.list(fixture.owner, false)[0].Id
	if err := fixture.resolve(fixture.owner, aboutDee, dismissPerson); err != nil {
		t.Fatal(err)
	}
	expect("dee's case closed", map[string]int{"owner": 1})
	if err := fixture.resolve(fixture.owner, aboutDee, dismissPerson); err != nil {
		t.Fatal(err)
	}
	expect("closing it again", map[string]int{})

	// A refused deactivation changes nothing.
	fixture.mustReport(fixture.ada, fixture.owner)
	expect("a case about the owner", map[string]int{"dee": 1})
	if err := fixture.resolve(fixture.dee, fixture.about(fixture.dee, fixture.owner).Id, deactivate); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("deactivating the owner: %v", err)
	}
	expect("a refused deactivation", map[string]int{})

	// A deactivated person is reported quietly.
	if err := fixture.resolve(fixture.dee, fixture.only(fixture.owner, fixture.bea).Id, deactivate); err != nil {
		t.Fatal(err)
	}
	expect("bea deactivated", map[string]int{"owner": 1, "dee": 1})
	fixture.mustReport(fixture.cal, fixture.bea)
	expect("a report of someone deactivated", map[string]int{})
}

// Deleting an account takes the filings it made and the cases about it.
func TestUserReportsOfDeletedAccounts(t *testing.T) {
	fixture := newUserReportsFixture(t)
	fixture.mustReport(fixture.ada, fixture.bea)
	fixture.mustReport(fixture.cal, fixture.bea)
	fixture.mustReport(fixture.ada, fixture.cal)
	if err := fixture.resolve(fixture.owner, fixture.list(fixture.owner, false)[0].Id, dismissPerson); err != nil {
		t.Fatal(err)
	}
	fixture.mustReport(fixture.bea, fixture.cal)

	sub := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(fixture.owner)))
	t.Cleanup(sub.Close)
	// Cal deletes his account: his filing on bea's case goes, and both his
	// cases, open and closed, with the filings in them.
	if _, err := fixture.svc.RemovePerson(context.Background(), authctx.UserID(fixture.cal), ""); err != nil {
		t.Fatal(err)
	}
	if heard := userReportsChanged(t, sub); heard != 1 {
		t.Errorf("the owner heard %d user_reports_changed, want 1", heard)
	}
	if n := fixture.count(`SELECT count(*) FROM user_reports WHERE subject_id = $1`, authctx.UserID(fixture.cal)); n != 0 {
		t.Errorf("cases about cal left: %d", n)
	}
	report := fixture.only(fixture.owner, fixture.bea)
	if len(report.Filings) != 1 || report.Filings[0].Reporter.GetUsername() != "ada" {
		t.Errorf("bea's case after cal went: %+v", report.Filings)
	}
	if n := fixture.count(`SELECT count(*) FROM user_report_filings`); n != 1 {
		t.Errorf("filings left = %d, want ada's 1", n)
	}

	// Ada deletes hers: bea's case stays, with no one's filing.
	if _, err := fixture.svc.RemovePerson(context.Background(), authctx.UserID(fixture.ada), ""); err != nil {
		t.Fatal(err)
	}
	if report := fixture.only(fixture.owner, fixture.bea); len(report.Filings) != 0 {
		t.Errorf("bea's case after ada went: %+v", report.Filings)
	}
}

// A closed case goes 90 days after it closed, with its filings; an open
// one is never swept.
func TestSweepUserReports(t *testing.T) {
	fixture := newUserReportsFixture(t)
	fixture.mustReport(fixture.ada, fixture.bea)
	fixture.mustReport(fixture.ada, fixture.cal)
	for _, report := range fixture.list(fixture.owner, false) {
		if report.Subject.Username == "bea" {
			if err := fixture.resolve(fixture.owner, report.Id, dismissPerson); err != nil {
				t.Fatal(err)
			}
		}
	}

	if swept, err := fixture.svc.SweepReports(context.Background(), time.Now().Add(89*day)); err != nil || swept != (chat.SweptReports{}) {
		t.Fatalf("sweep at 89 days: %+v %v, want nothing", swept, err)
	}
	swept, err := fixture.svc.SweepReports(context.Background(), time.Now().Add(91*day))
	if err != nil || swept != (chat.SweptReports{UserReports: 1}) {
		t.Fatalf("sweep at 91 days: %+v %v, want one case about a person", swept, err)
	}
	if closed := fixture.list(fixture.owner, true); len(closed) != 0 {
		t.Errorf("closed cases after the sweep: %+v", closed)
	}
	fixture.only(fixture.owner, fixture.cal)
	if n := fixture.count(`SELECT count(*) FROM user_report_filings`); n != 1 {
		t.Errorf("filings after the sweep = %d, want the open case's 1", n)
	}
	if swept, err := fixture.svc.SweepReports(context.Background(), time.Now().Add(3650*day)); err != nil || swept != (chat.SweptReports{}) {
		t.Errorf("sweep in ten years: %+v %v, want nothing", swept, err)
	}
}

// Two admins closing one case at once take turns: whichever wins, the
// account is deactivated exactly when the case says so, and the other
// is told the case closed another way.
func TestResolveUserReportRace(t *testing.T) {
	for round := range 5 {
		fixture := newUserReportsFixture(t)
		fixture.mustReport(fixture.ada, fixture.bea)
		id := fixture.only(fixture.owner, fixture.bea).Id
		var wait sync.WaitGroup
		errs := make([]error, 2)
		for index, attempt := range []struct {
			person  context.Context
			outcome chatv1.UserReportOutcome
		}{{fixture.owner, dismissPerson}, {fixture.dee, deactivate}} {
			wait.Add(1)
			go func() {
				defer wait.Done()
				errs[index] = fixture.resolve(attempt.person, id, attempt.outcome)
			}()
		}
		wait.Wait()
		var status int
		var deactivated bool
		if err := fixture.pool.QueryRow(context.Background(),
			`SELECT r.status, u.deactivated_at IS NOT NULL FROM user_reports r JOIN users u ON u.id = r.subject_id WHERE r.id = $1`, id).
			Scan(&status, &deactivated); err != nil {
			t.Fatal(err)
		}
		if deactivated != (status == 2) {
			t.Errorf("round %d: case status %d with bea deactivated %v", round, status, deactivated)
		}
		failed := 0
		for _, err := range errs {
			if err != nil {
				failed++
				if code(err) != connect.CodeFailedPrecondition {
					t.Errorf("round %d: the loser was told %v", round, err)
				}
			}
		}
		if failed != 1 {
			t.Errorf("round %d: %v, want one refusal", round, errs)
		}
	}
}

// The closed list runs newest closed first, whenever a case opened, and
// pages in that order; the open list runs newest opened first.
func TestListUserReportsClosedOrder(t *testing.T) {
	fixture := newUserReportsFixture(t)
	// Opened in the order bea, cal, ada; closed cal, ada, bea.
	for _, subject := range []context.Context{fixture.bea, fixture.cal, fixture.ada} {
		fixture.mustReport(fixture.dee, subject)
	}
	open := fixture.list(fixture.owner, false)
	if len(open) != 3 || open[0].Subject.Username != "ada" || open[2].Subject.Username != "bea" {
		t.Fatalf("open: %+v", open)
	}
	for _, subject := range []context.Context{fixture.cal, fixture.ada, fixture.bea} {
		if err := fixture.resolve(fixture.owner, fixture.about(fixture.owner, subject).Id, dismissPerson); err != nil {
			t.Fatal(err)
		}
	}

	page := func(before string) []string {
		t.Helper()
		res, err := fixture.svc.ListUserReports(fixture.owner, connect.NewRequest(&chatv1.ListUserReportsRequest{
			Closed: true, BeforeId: before, Limit: 2,
		}))
		if err != nil {
			t.Fatal(err)
		}
		var names []string
		for _, report := range res.Msg.Reports {
			names = append(names, report.Subject.Username+"@"+report.Id)
		}
		return names
	}
	nameOf := func(entry string) string { return entry[:strings.Index(entry, "@")] }
	idOf := func(entry string) string { return entry[strings.Index(entry, "@")+1:] }

	first := page("")
	if len(first) != 2 || nameOf(first[0]) != "bea" || nameOf(first[1]) != "ada" {
		t.Fatalf("first closed page: %v, want bea (opened first, closed last) then ada", first)
	}
	second := page(idOf(first[1]))
	if len(second) != 1 || nameOf(second[0]) != "cal" {
		t.Fatalf("second closed page: %v, want cal", second)
	}
	if rest := page(idOf(second[0])); len(rest) != 0 {
		t.Errorf("after the last closed case: %v", rest)
	}
}

// A deleted account's filings going changes the admins' queue even when
// no case is about the person: the admins hear it, less the person the
// case is about.
func TestDeletedReporterTellsTheAdmins(t *testing.T) {
	fixture := newUserReportsFixture(t)
	fixture.mustReport(fixture.ada, fixture.dee)
	owner := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(fixture.owner)))
	t.Cleanup(owner.Close)
	dee := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(fixture.dee)))
	t.Cleanup(dee.Close)
	if _, err := fixture.svc.RemovePerson(context.Background(), authctx.UserID(fixture.ada), ""); err != nil {
		t.Fatal(err)
	}
	if heard := userReportsChanged(t, owner); heard != 1 {
		t.Errorf("the owner heard %d, want 1", heard)
	}
	if heard := userReportsChanged(t, dee); heard != 0 {
		t.Errorf("dee, the case's subject, heard %d, want 0", heard)
	}
}

// Two people reporting someone at once, with no case yet, join one case.
func TestReportUserConcurrentReportersJoinOneCase(t *testing.T) {
	for round := range 5 {
		fixture := newUserReportsFixture(t)
		var wait sync.WaitGroup
		errs := make([]error, 2)
		for index, reporter := range []context.Context{fixture.ada, fixture.cal} {
			wait.Add(1)
			go func() {
				defer wait.Done()
				errs[index] = fixture.report(reporter, authctx.UserID(fixture.bea), chatv1.ReportReason_REPORT_REASON_SPAM, "")
			}()
		}
		wait.Wait()
		if errs[0] != nil || errs[1] != nil {
			t.Fatalf("round %d: %v", round, errs)
		}
		if report := fixture.only(fixture.owner, fixture.bea); len(report.Filings) != 2 {
			t.Errorf("round %d: filings %+v, want both", round, report.Filings)
		}
		if cases := fixture.count(`SELECT count(*) FROM user_reports`); cases != 1 {
			t.Errorf("round %d: %d cases, want 1", round, cases)
		}
	}
}

// A report of a deactivated account writes nothing but still takes one
// of the reporter's reports for the hour, so the limit says nothing of
// the account's state either.
func TestReportUserDeactivatedCostsAReport(t *testing.T) {
	fixture := newUserReportsFixture(t)
	fixture.svc.UseReportThrottle(&hourly{left: map[string]int{authctx.UserID(fixture.ada): 1}})
	fixture.exec(`UPDATE users SET deactivated_at = now() WHERE id = $1`, authctx.UserID(fixture.cal))
	if err := fixture.report(fixture.ada, authctx.UserID(fixture.cal), chatv1.ReportReason_REPORT_REASON_SPAM, ""); err != nil {
		t.Fatalf("reporting a deactivated account: %v", err)
	}
	if err := fixture.report(fixture.ada, authctx.UserID(fixture.bea), chatv1.ReportReason_REPORT_REASON_SPAM, ""); code(err) != connect.CodeResourceExhausted {
		t.Errorf("the next report: %v, want resource exhausted", err)
	}
}

// A report that raced the account's deletion can leave an open case
// about a deleted account (ReportUser reads the account through a port,
// before its transaction). An admin can still close it either way.
func TestResolveUserReportAboutDeletedAccount(t *testing.T) {
	fixture := newUserReportsFixture(t)
	fixture.mustReport(fixture.ada, fixture.bea)
	fixture.mustReport(fixture.ada, fixture.cal)
	for _, person := range []context.Context{fixture.bea, fixture.cal} {
		fixture.exec(`UPDATE users SET deleted_at = now(), deactivated_at = now() WHERE id = $1`, authctx.UserID(person))
	}
	if err := fixture.resolve(fixture.owner, fixture.about(fixture.owner, fixture.bea).Id, dismissPerson); err != nil {
		t.Fatal(err)
	}
	if err := fixture.resolve(fixture.owner, fixture.only(fixture.owner, fixture.cal).Id, deactivate); err != nil {
		t.Fatal(err)
	}
	if open := fixture.count(`SELECT count(*) FROM user_reports WHERE status = 1`); open != 0 {
		t.Errorf("%d cases still open", open)
	}
}
