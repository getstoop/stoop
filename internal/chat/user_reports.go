package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/pbtime"
	"github.com/getstoop/stoop/internal/rowid"
)

// Person reports: a person reports another person to the server's admins
// (instance.users.manage), who deactivate the account or dismiss the
// report. One open case per person (user_reports), one filing per person
// who reported them in it (user_report_filings). The rate limit is the
// one message reports use (reports.go): ten an hour across both kinds.

// user_reports.status.
const (
	userReportOpen        int16 = 1
	userReportDeactivated int16 = 2
	userReportDismissed   int16 = 3
)

// resolveLockTries and resolveLockPause are how long ResolveUserReport
// waits for another admin's close of the same case: about ten seconds,
// which a deactivation takes far less than.
const (
	resolveLockTries = 100
	resolveLockPause = 100 * time.Millisecond
)

// userReportHistory is how far back a case's counts of what came before
// about the same person reach. The same span as reportRetention, so a
// count never reaches past what the sweep keeps.
const userReportHistory = reportRetention

// ServerAdmins is chat's port for who administers the server: the
// people who review reports of a person and hear when they change.
// Backed by auth, wired in internal/app.
type ServerAdmins interface {
	// ActiveAdminIDs is every active person account with the admin
	// role.
	ActiveAdminIDs(ctx context.Context) ([]string, error)
}

// AccountDeactivator is chat's port for deactivating an account through
// a report of a person. Backed by auth's own deactivation, with every
// refusal it makes (the owner, the last active admin), wired in
// internal/app.
type AccountDeactivator interface {
	// DeactivateAccount deactivates the account, keeping the time of an
	// earlier deactivation, and revokes every credential it holds either
	// way, so it may be called again after a failure.
	DeactivateAccount(ctx context.Context, userID string) error
}

// UseUserReportPorts wires the ports reports of a person need. Without
// them nobody hears of a case, and a deactivation through one is
// unavailable.
func (s *Service) UseUserReportPorts(admins ServerAdmins, deactivator AccountDeactivator) {
	s.serverAdmins = admins
	s.deactivator = deactivator
}

// ReportUser opens a case about a person, or adds the caller's filing to
// the open one. The answer is the same either way, the same again when
// the caller has reported them already, and the same for an account
// that is deactivated, about which nothing is written.
func (s *Service) ReportUser(ctx context.Context, req *connect.Request[chatv1.ReportUserRequest]) (*connect.Response[chatv1.ReportUserResponse], error) {
	// A bot's token may carry preferences.manage, the gate's action, but a
	// report is a person's word.
	if err := refuseBot(ctx, "a bot can't report anyone"); err != nil {
		return nil, err
	}
	reason := req.Msg.Reason
	if _, known := chatv1.ReportReason_name[int32(reason)]; !known || reason == chatv1.ReportReason_REPORT_REASON_UNSPECIFIED {
		return nil, apierr.Field(connect.CodeInvalidArgument, "reason", errors.New("choose a reason for the report"))
	}
	note, err := reportNote(req.Msg.Note)
	if err != nil {
		return nil, err
	}
	if err := rowid.Require(req.Msg.UserId, "user"); err != nil {
		return nil, err
	}
	userID := authctx.UserID(ctx)
	subjectID := req.Msg.UserId
	if subjectID == userID {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("you can't report yourself"))
	}
	subject, found, err := s.lookupUser(ctx, subjectID)
	if err != nil {
		return nil, fmt.Errorf("look up user: %w", err)
	}
	if !found || subject.Deleted {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("user not found"))
	}
	if subject.Kind == authctx.KindBot {
		return nil, connect.NewError(connect.CodeFailedPrecondition,
			errors.New("a bot can't be reported; ask a server admin about it"))
	}
	if err := s.allowReport(ctx, userID); err != nil {
		return nil, err
	}
	// Deactivated already: there is nothing for an admin to do, and the
	// answer must not tell the caller so.
	if subject.Deactivated {
		return connect.NewResponse(&chatv1.ReportUserResponse{}), nil
	}

	admins, err := s.UserReportAdmins(ctx, userID, subjectID)
	if err != nil {
		return nil, err
	}
	var filed userReportFiled
	var told []dbgen.ActivityItem
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if filed, err = fileUserReport(ctx, qtx, subjectID, userID, int16(reason), note); err != nil || !filed.added {
			return err
		}
		told, err = recordUserReportActivity(ctx, qtx, filed.reportID, userID, admins)
		return err
	})
	if err != nil {
		return nil, err
	}
	if filed.opened || filed.added {
		s.publishUserReportsChanged(ctx, subjectID)
	}
	s.publishUserReportActivity(ctx, subjectID, told)
	return connect.NewResponse(&chatv1.ReportUserResponse{}), nil
}

// userReportFiled is what one report of a person did: the case it went
// to, whether it opened that case, and whether it added the reporter's
// filing (a repeat by the same person does neither).
type userReportFiled struct {
	reportID string
	opened   bool
	added    bool
}

// fileUserReport writes one report of a person in the caller's
// transaction: it opens a case, or joins the open one, and adds the
// reporter's filing. Joining locks the open case, so a close waits for
// the filing or the filing finds the case closed and opens a new one.
func fileUserReport(ctx context.Context, qtx *dbgen.Queries, subjectID, reporterID string, reason int16, note string) (userReportFiled, error) {
	var filed userReportFiled
	// Each pass either opens a case or finds the open one; one closed in
	// between sends it round again. Three passes is two such races.
	for range 3 {
		reportID, err := qtx.OpenUserReport(ctx, dbgen.OpenUserReportParams{ID: rowid.New(), SubjectID: subjectID})
		if err == nil {
			filed = userReportFiled{reportID: reportID, opened: true}
			break
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return filed, fmt.Errorf("open report: %w", err)
		}
		reportID, err = qtx.LockOpenUserReport(ctx, subjectID)
		if err == nil {
			filed = userReportFiled{reportID: reportID}
			break
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return filed, fmt.Errorf("find open report: %w", err)
		}
	}
	if filed.reportID == "" {
		return filed, connect.NewError(connect.CodeAborted, errors.New("the report changed while it was sent; try again"))
	}
	added, err := qtx.AddUserReportFiling(ctx, dbgen.AddUserReportFilingParams{
		ReportID: filed.reportID, ReporterID: reporterID, Reason: reason, Note: note,
	})
	if err != nil {
		return filed, fmt.Errorf("add filing: %w", err)
	}
	filed.added = added > 0
	return filed, nil
}

// errUserReportNotFound is also the answer for a case about the caller,
// so the refusal does not tell them they were reported, and for a caller
// who is not a server admin, so it does not confirm the id.
func errUserReportNotFound() error {
	return connect.NewError(connect.CodeNotFound, errors.New("report not found"))
}

// ListUserReports is a page of the server's cases about people for an
// admin.
func (s *Service) ListUserReports(ctx context.Context, req *connect.Request[chatv1.ListUserReportsRequest]) (*connect.Response[chatv1.ListUserReportsResponse], error) {
	if err := apierr.RequireAction(ctx, authctx.InstanceUsersManage); err != nil {
		return nil, err
	}
	statuses := []int16{userReportOpen}
	if req.Msg.Closed {
		statuses = []int16{userReportDeactivated, userReportDismissed}
	}
	var before *string
	if req.Msg.BeforeId != "" {
		if _, err := uuid.Parse(req.Msg.BeforeId); err != nil {
			return nil, apierr.Field(connect.CodeInvalidArgument, "before_id", errors.New("before_id is not a report id"))
		}
		before = &req.Msg.BeforeId
	}
	rows, err := s.q.ListUserReports(ctx, dbgen.ListUserReportsParams{
		Since:    time.Now().Add(-userReportHistory),
		Statuses: statuses, ViewerID: authctx.UserID(ctx), BeforeID: before,
		Lim: clampPageSize(req.Msg.Limit, defaultReportPage, maxReportPage),
	})
	if err != nil {
		return nil, fmt.Errorf("list reports: %w", err)
	}
	reports, err := s.renderUserReports(ctx, rows)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.ListUserReportsResponse{Reports: reports}), nil
}

// renderUserReports is the cases as an admin sees them, each with its
// filings and the people it names.
func (s *Service) renderUserReports(ctx context.Context, rows []dbgen.ListUserReportsRow) ([]*chatv1.UserReport, error) {
	if len(rows) == 0 {
		return nil, nil
	}
	reportIDs := make([]string, len(rows))
	var personIDs []string
	for index, row := range rows {
		reportIDs[index] = row.ID
		personIDs = append(personIDs, row.SubjectID)
		if row.ClosedBy != nil {
			personIDs = append(personIDs, *row.ClosedBy)
		}
	}
	filings, err := s.q.ListUserReportFilings(ctx, reportIDs)
	if err != nil {
		return nil, fmt.Errorf("list filings: %w", err)
	}
	for _, filing := range filings {
		personIDs = append(personIDs, filing.ReporterID)
	}
	users, err := s.usersByID(ctx, personIDs)
	if err != nil {
		return nil, fmt.Errorf("resolve people: %w", err)
	}
	people := make(map[string]*chatv1.MessageAuthor, len(users))
	for id, user := range users {
		people[id] = authorOf(user)
	}
	filingsByReport := map[string][]*chatv1.UserReportFiling{}
	for _, filing := range filings {
		filingsByReport[filing.ReportID] = append(filingsByReport[filing.ReportID], &chatv1.UserReportFiling{
			Reporter:  authorOrUnknown(people, filing.ReporterID),
			Reason:    chatv1.ReportReason(filing.Reason),
			Note:      filing.Note,
			CreatedAt: timestamppb.New(filing.CreatedAt),
		})
	}

	out := make([]*chatv1.UserReport, len(rows))
	for index, row := range rows {
		item := &chatv1.UserReport{
			Id:                             row.ID,
			Subject:                        userReportSubject(row.SubjectID, users),
			Status:                         chatv1.UserReportStatus(row.Status),
			Filings:                        filingsByReport[row.ID],
			ClosedAt:                       pbtime.OrNil(row.ClosedAt),
			CreatedAt:                      timestamppb.New(row.CreatedAt),
			EarlierDeactivatedCount:        row.EarlierDeactivated,
			EarlierDismissedCount:          row.EarlierDismissed,
			ReportedMessagesRemovedCount:   row.MessagesRemoved,
			ReportedMessagesDismissedCount: row.MessagesDismissed,
			ReportedMessagesOpenCount:      row.MessagesOpen,
		}
		if row.ClosedBy != nil {
			item.ClosedBy = authorOrUnknown(people, *row.ClosedBy)
		}
		out[index] = item
	}
	return out, nil
}

// userReportSubject is the reported person as an admin reviewing the case
// sees them; only the id when the directory no longer knows them.
func userReportSubject(id string, users map[string]UserRecord) *chatv1.UserReportSubject {
	user, found := users[id]
	if !found {
		return &chatv1.UserReportSubject{Id: id, Username: "unknown"}
	}
	return &chatv1.UserReportSubject{
		Id: user.ID, Username: user.Username, DisplayName: user.DisplayName,
		AvatarFileId: user.AvatarFileID, CreatedAt: timestamppb.New(user.CreatedAt),
		Owner: user.Owner, Admin: user.InstanceAdmin, Deactivated: user.Deactivated,
	}
}

// ResolveUserReport closes an open case: dismissed, or deactivated with
// the account deactivated first. A closed case is answered by how it
// closed: the same outcome again succeeds and changes nothing, another
// is refused, and never deactivates anyone.
func (s *Service) ResolveUserReport(ctx context.Context, req *connect.Request[chatv1.ResolveUserReportRequest]) (*connect.Response[chatv1.ResolveUserReportResponse], error) {
	outcome := req.Msg.Outcome
	if outcome != chatv1.UserReportOutcome_USER_REPORT_OUTCOME_DEACTIVATE &&
		outcome != chatv1.UserReportOutcome_USER_REPORT_OUTCOME_DISMISS {
		return nil, apierr.Field(connect.CodeInvalidArgument, "outcome", errors.New("choose to deactivate the account or dismiss the report"))
	}
	if !authctx.Allows(ctx, authctx.InstanceUsersManage) {
		return nil, errUserReportNotFound()
	}
	if err := rowid.Require(req.Msg.ReportId, "report"); err != nil {
		return nil, err
	}
	status := userReportDismissed
	if outcome == chatv1.UserReportOutcome_USER_REPORT_OUTCOME_DEACTIVATE {
		status = userReportDeactivated
	}
	userID := authctx.UserID(ctx)
	var closed dbgen.CloseUserReportRow
	resolve := func(qtx *dbgen.Queries) error {
		closed = dbgen.CloseUserReportRow{}
		// The case stays locked from here to the close, so a second admin
		// acting on it at once tries again, then finds it closed.
		report, err := qtx.LockUserReport(ctx, req.Msg.ReportId)
		if err != nil {
			return apierr.NotFoundOr(err, "report")
		}
		if report.SubjectID == userID {
			return errUserReportNotFound()
		}
		if report.Status != userReportOpen {
			if report.Status != status {
				return connect.NewError(connect.CodeFailedPrecondition, errors.New("another admin already closed this report"))
			}
			return nil
		}
		// Deactivated first, through auth and its refusals: a refusal
		// rolls back and leaves the case open, and a failure after it is
		// retried by resolving again.
		if status == userReportDeactivated {
			if err := s.deactivateReported(ctx, report.SubjectID); err != nil {
				return err
			}
		}
		if closed, err = qtx.CloseUserReport(ctx, dbgen.CloseUserReportParams{
			ID: report.ID, Status: status, ClosedBy: userID,
		}); err != nil {
			return fmt.Errorf("close report: %w", err)
		}
		return nil
	}
	err := s.inTx(ctx, resolve)
	// Another admin is closing the case. Wait for them with no connection
	// held, since they may need one from the pool to deactivate, then read
	// how it closed.
	for wait := 0; db.HasCode(err, db.LockNotAvailable) && wait < resolveLockTries; wait++ {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(resolveLockPause):
		}
		err = s.inTx(ctx, resolve)
	}
	if db.HasCode(err, db.LockNotAvailable) {
		return nil, connect.NewError(connect.CodeAborted, errors.New("another admin is closing this report; try again"))
	}
	if err != nil {
		return nil, err
	}
	if closed.ID != "" {
		s.publishUserReportsChanged(ctx, closed.SubjectID)
	}
	return connect.NewResponse(&chatv1.ResolveUserReportResponse{}), nil
}

// deactivateReported deactivates the account a case is about, through
// auth. An account deactivated already (elsewhere, or by an earlier try
// whose close or revocation failed) keeps its deactivation time and has
// its credentials revoked again, so a retry always ends signed out.
func (s *Service) deactivateReported(ctx context.Context, subjectID string) error {
	if s.deactivator == nil {
		return connect.NewError(connect.CodeUnavailable, errors.New("deactivating an account is unavailable here"))
	}
	return s.deactivator.DeactivateAccount(ctx, subjectID)
}

// UserReportAdmins is who reviews reports of a person and hears about
// them: every active server admin, less the ids in except.
func (s *Service) UserReportAdmins(ctx context.Context, except ...string) ([]string, error) {
	if s.serverAdmins == nil {
		return nil, nil
	}
	admins, err := s.serverAdmins.ActiveAdminIDs(ctx)
	if err != nil {
		return nil, fmt.Errorf("list server admins: %w", err)
	}
	return slices.DeleteFunc(admins, func(id string) bool { return slices.Contains(except, id) }), nil
}

// publishUserReportsChanged tells the server's admins that the cases
// about people changed: one opened, gained or lost a filing, closed, or
// went with the account it was about. It goes to the own topic of each
// active admin, never to a person the cases concerned are about
// (subjectIDs), who sees nothing of them. Called after the commit.
func (s *Service) publishUserReportsChanged(ctx context.Context, subjectIDs ...string) {
	admins, err := s.UserReportAdmins(ctx, subjectIDs...)
	if err != nil {
		slog.Default().Warn("could not list the server's admins for an event", "err", err)
		return
	}
	ev := events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_UserReportsChanged{UserReportsChanged: &realtimev1.UserReportsChanged{}},
	})
	for _, id := range admins {
		s.bus.Publish(events.UserTopic(id), ev)
	}
}
