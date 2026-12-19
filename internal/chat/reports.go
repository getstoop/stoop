package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/pbtime"
	"github.com/getstoop/stoop/internal/rowid"
)

// Content reports: a member reports a channel message to the space's
// moderators (messages.moderate), who remove it or dismiss the report.
// One case per message (message_reports), one filing per person who
// reported it (message_report_filings).

// message_reports.status.
const (
	reportOpen      int16 = 1
	reportRemoved   int16 = 2
	reportDismissed int16 = 3
)

// ReportsPerHour is how many reports one person files in an hour. The
// limiter is a bucket: all of them at once, then one back every
// reportRefill.
const ReportsPerHour = 10

// reportRefill is the Retry-After of a limited report, in seconds.
const reportRefill = 3600 / ReportsPerHour

const (
	maxReportNote     = 500
	defaultReportPage = 50
	maxReportPage     = 100
)

// errReportNotFound is also the answer for a case about the caller's own
// message, so the refusal does not tell them it was reported, and for a
// case the caller may not moderate, so it does not confirm the id.
func errReportNotFound() error {
	return connect.NewError(connect.CodeNotFound, errors.New("report not found"))
}

// UseReportThrottle wires the per-user limiter on ReportMessage. Nil
// means unlimited.
func (s *Service) UseReportThrottle(t Throttle) { s.reportThrottle = t }

// ReportMessage opens a case for a message, or adds the caller's filing
// to the open one. The answer is the same either way, and the same again
// when the caller has reported it already.
func (s *Service) ReportMessage(ctx context.Context, req *connect.Request[chatv1.ReportMessageRequest]) (*connect.Response[chatv1.ReportMessageResponse], error) {
	reason := req.Msg.Reason
	if _, known := chatv1.ReportReason_name[int32(reason)]; !known || reason == chatv1.ReportReason_REPORT_REASON_UNSPECIFIED {
		return nil, apierr.Field(connect.CodeInvalidArgument, "reason", errors.New("choose a reason for the report"))
	}
	note, err := reportNote(req.Msg.Note)
	if err != nil {
		return nil, err
	}
	userID := authctx.UserID(ctx)
	msg, err := s.q.GetMessage(ctx, req.Msg.MessageId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "message")
	}
	channel, err := s.accessChannel(ctx, msg.ChannelID)
	if err != nil {
		return nil, err
	}
	if err := requireChannelAction(ctx, channel, authctx.MessagesRead, authctx.DMsRead); err != nil {
		return nil, err
	}
	if isDM(channel) {
		return nil, connect.NewError(connect.CodeInvalidArgument,
			errors.New("direct messages can't be reported; you can block the person instead"))
	}
	// A person reports what they can read; a bot only with the grant.
	if id, _ := authctx.From(ctx); id.Kind == authctx.KindBot &&
		!authctx.CoversSpace(ctx, authctx.MessagesReport, *channel.SpaceID) {
		return nil, connect.NewError(connect.CodePermissionDenied, authctx.Refusal(ctx, authctx.MessagesReport))
	}
	if err := refuseUnreportable(msg, userID); err != nil {
		return nil, err
	}
	if err := s.allowReport(ctx, userID); err != nil {
		return nil, err
	}
	files, err := s.attachmentNames(ctx, msg.ID)
	if err != nil {
		return nil, err
	}

	// Who hears of it: the space's moderators, less the reporter and the
	// message's author (report_activity.go).
	moderators, err := s.ReportModerators(ctx, *channel.SpaceID, userID, msg.AuthorID)
	if err != nil {
		return nil, err
	}

	// Whether this report opened a case, or added the caller's filing to
	// one: a repeat by the same person does neither.
	var opened, filed bool
	// The activity items the filing created, and the case they preview:
	// its copy of the message, which for a filing that joins a case is
	// not the message as it reads now.
	var told []dbgen.ActivityItem
	var reported dbgen.MessageReport
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		told = nil
		// The channel row orders this against a delete of the message,
		// which closes its case: a report lands before it or finds the
		// message gone.
		if _, err := qtx.LockChannel(ctx, channel.ID); err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
		live, err := liveMessage(ctx, qtx, msg.ID)
		if err != nil {
			return err
		}
		copied, err := reportedText(ctx, qtx, live)
		if err != nil {
			return err
		}
		reportID, err := qtx.OpenMessageReport(ctx, dbgen.OpenMessageReportParams{
			ID: rowid.New(), SpaceID: *channel.SpaceID, ChannelID: channel.ID,
			MessageID: &live.ID, AuthorID: &live.AuthorID, MessageSentAt: live.CreatedAt,
			SnapshotText: copied, SnapshotFiles: files,
		})
		opened = err == nil
		if errors.Is(err, pgx.ErrNoRows) {
			// It has an open case already: this report joins it.
			reportID, err = qtx.GetOpenMessageReportID(ctx, &live.ID)
		}
		if err != nil {
			return fmt.Errorf("open report: %w", err)
		}
		added, err := qtx.AddMessageReportFiling(ctx, dbgen.AddMessageReportFilingParams{
			ReportID: reportID, ReporterID: userID, Reason: int16(reason), Note: note,
		})
		if err != nil {
			return fmt.Errorf("add filing: %w", err)
		}
		filed = added > 0
		if !filed {
			return nil
		}
		if reported, err = qtx.GetMessageReport(ctx, reportID); err != nil {
			return fmt.Errorf("read report: %w", err)
		}
		told, err = recordReportActivity(ctx, qtx, reportID, *channel.SpaceID, userID, moderators)
		return err
	})
	if err != nil {
		return nil, err
	}
	if opened || filed {
		s.publishReportActivity(ctx, *channel.SpaceID, told, reported.SnapshotText, reported.SnapshotFiles)
		s.publishReportsChanged(ctx, *channel.SpaceID, msg.AuthorID)
	}
	return connect.NewResponse(&chatv1.ReportMessageResponse{}), nil
}

// reportNote is a report's note as stored: trimmed, at most
// maxReportNote characters, possibly empty.
func reportNote(raw string) (string, error) {
	note := strings.TrimSpace(normaliseLineEndings(raw))
	if strings.ContainsRune(note, 0) {
		return "", apierr.Field(connect.CodeInvalidArgument, "note", errors.New("a note can't contain a NUL character"))
	}
	if utf8.RuneCountInString(note) > maxReportNote {
		return "", apierr.Field(connect.CodeInvalidArgument, "note",
			fmt.Errorf("a note must be %d characters or fewer", maxReportNote))
	}
	return note, nil
}

// refuseUnreportable refuses a report of a deleted message, a system row
// other than a poll or an event's card, and the reporter's own message.
func refuseUnreportable(msg messageRow, reporterID string) error {
	if msg.DeletedAt != nil {
		return placeholderError()
	}
	if msg.Kind != 0 && msg.Kind != kindPoll && msg.Kind != kindScheduledEvent {
		return connect.NewError(connect.CodeFailedPrecondition,
			errors.New("that message records something that happened in the channel; it can't be reported"))
	}
	if msg.AuthorID == reporterID {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("you can't report your own message"))
	}
	return nil
}

// allowReport takes one of the caller's reports for the hour.
func (s *Service) allowReport(ctx context.Context, userID string) error {
	if s.reportThrottle == nil {
		return nil
	}
	allowed, err := s.reportThrottle.Allow(ctx, userID)
	if err != nil {
		return connect.NewError(connect.CodeUnavailable, errors.New("reporting is unavailable right now; try again in a moment"))
	}
	if !allowed {
		refusal := connect.NewError(connect.CodeResourceExhausted, errors.New("too many reports; try again later"))
		refusal.Meta().Set("Retry-After", strconv.Itoa(reportRefill))
		return refusal
	}
	return nil
}

// attachmentNames is the names of a message's files, in order, for a
// report's copy. A file with no name left (expired) is left out.
func (s *Service) attachmentNames(ctx context.Context, messageID string) ([]string, error) {
	names := []string{}
	ids, err := s.q.ListAttachmentFileIDsForMessage(ctx, messageID)
	if err != nil {
		return nil, fmt.Errorf("list attachments: %w", err)
	}
	if len(ids) == 0 || s.files == nil {
		return names, nil
	}
	records, err := s.fileRecords(ctx, ids)
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		if name := records[id].Name; name != "" {
			names = append(names, name)
		}
	}
	return names, nil
}

// reportsChange is what a write did to a space's open cases, for
// reports_changed once it has committed: whether any case changed, and
// the one person who wrote every message concerned, "" when they are by
// several people or the author is not known.
type reportsChange struct {
	changed    bool
	soleAuthor string
}

// changeToCases is the reportsChange for cases about messages by these
// authors, one entry per case.
func changeToCases(authors []*string) reportsChange {
	change := reportsChange{changed: len(authors) > 0}
	for index, author := range authors {
		if author == nil || (index > 0 && *author != change.soleAuthor) {
			change.soleAuthor = ""
			return change
		}
		change.soleAuthor = *author
	}
	return change
}

// reportedAuthor is who wrote a case's message, "" once their row is gone.
func reportedAuthor(report dbgen.MessageReport) string {
	if report.AuthorID == nil {
		return ""
	}
	return *report.AuthorID
}

// closeReportsOfDeleted closes the open cases about messages the tombstone
// path is deleting, as removed by whoever deleted them, and says what
// closed, for the caller to publish reports_changed once it has
// committed. The caller holds the channel row.
func closeReportsOfDeleted(ctx context.Context, qtx *dbgen.Queries, messageIDs []string, deletedBy string) (reportsChange, error) {
	authors, err := qtx.CloseReportsOfDeletedMessages(ctx, dbgen.CloseReportsOfDeletedMessagesParams{
		MessageIds: messageIDs, ClosedBy: deletedBy,
	})
	if err != nil {
		return reportsChange{}, fmt.Errorf("close reports: %w", err)
	}
	return changeToCases(authors), nil
}

// ReportModerators is who reviews a space's reports and hears about
// them: its admins, its owner and any member who is a server admin,
// without the ids in except. A bot is never one, whatever its
// credential carries. A server admin who has not joined is not among
// them, as with every other event of a space, and nor is a deactivated
// account, which would only pile up items nobody reads.
func (s *Service) ReportModerators(ctx context.Context, spaceID string, except ...string) ([]string, error) {
	members, err := s.q.ListSpaceMembers(ctx, spaceID)
	if err != nil {
		return nil, fmt.Errorf("list members: %w", err)
	}
	var candidates []dbgen.SpaceMember
	ids := make([]string, 0, len(members))
	for _, member := range members {
		if slices.Contains(except, member.UserID) || Role(member.Role) == RoleBot {
			continue
		}
		candidates = append(candidates, member)
		ids = append(ids, member.UserID)
	}
	users, err := s.usersByID(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("resolve members: %w", err)
	}
	var moderators []string
	for _, member := range candidates {
		user := users[member.UserID]
		switch {
		case user.Deactivated:
		case Role(member.Role) == RoleAdmin, Role(member.Role) == RoleOwner:
			moderators = append(moderators, member.UserID)
		// A server admin holds admin in a space they joined as a member.
		case Role(member.Role) == RoleMember && user.InstanceAdmin:
			moderators = append(moderators, member.UserID)
		}
	}
	return moderators, nil
}

// publishReportsChanged tells the space's moderators that its reports
// changed: a case opened, gained a filing or closed. It goes to the own
// topic of each of them and never to the space's, which every member
// hears. author is who wrote the reported message, or every message
// concerned ("" when there is no one such person): they are left out,
// since a moderator sees nothing of a case about their own message. It
// carries no count, since each moderator's leaves out their own
// messages. Called after the commit.
func (s *Service) publishReportsChanged(ctx context.Context, spaceID, author string) {
	moderators, err := s.ReportModerators(ctx, spaceID, author)
	if err != nil {
		slog.Default().Warn("could not list a space's moderators for an event", "space_id", spaceID, "err", err)
		return
	}
	ev := events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ReportsChanged{ReportsChanged: &realtimev1.ReportsChanged{SpaceId: spaceID}},
	})
	for _, id := range moderators {
		s.bus.Publish(events.UserTopic(id), ev)
	}
}

// fillOpenReportCounts sets open_report_count on the spaces rendered for
// viewerID where they hold messages.moderate, as my_permissions already
// says it (the role, narrowed to the credential). Everyone else's stays
// zero. One query for all of them.
func (s *Service) fillOpenReportCounts(ctx context.Context, viewerID string, spaces ...*chatv1.Space) error {
	moderated := map[string]*chatv1.Space{}
	var ids []string
	for _, space := range spaces {
		if slices.Contains(space.MyPermissions, accessv1.Permission_PERMISSION_MESSAGES_MODERATE) {
			moderated[space.Id] = space
			ids = append(ids, space.Id)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := s.q.CountOpenMessageReports(ctx, dbgen.CountOpenMessageReportsParams{SpaceIds: ids, ViewerID: viewerID})
	if err != nil {
		return fmt.Errorf("count open reports: %w", err)
	}
	for _, row := range rows {
		moderated[row.SpaceID].OpenReportCount = row.OpenCount
	}
	return nil
}

// ListMessageReports is a page of a space's cases for a moderator.
func (s *Service) ListMessageReports(ctx context.Context, req *connect.Request[chatv1.ListMessageReportsRequest]) (*connect.Response[chatv1.ListMessageReportsResponse], error) {
	spaceID := req.Msg.SpaceId
	if spaceID == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("space_id is required"))
	}
	if err := s.requirePermission(ctx, spaceID, authctx.MessagesModerate); err != nil {
		return nil, err
	}
	statuses := []int16{reportOpen}
	if req.Msg.Closed {
		statuses = []int16{reportRemoved, reportDismissed}
	}
	var before *string
	if req.Msg.BeforeId != "" {
		before = &req.Msg.BeforeId
	}
	rows, err := s.q.ListMessageReports(ctx, dbgen.ListMessageReportsParams{
		SpaceID: spaceID, ViewerID: authctx.UserID(ctx), Statuses: statuses, BeforeID: before,
		Lim: clampPageSize(req.Msg.Limit, defaultReportPage, maxReportPage),
	})
	if err != nil {
		return nil, fmt.Errorf("list reports: %w", err)
	}
	reports, err := s.renderReports(ctx, rows)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.ListMessageReportsResponse{Reports: reports}), nil
}

// renderReports is the cases as a moderator sees them, each with its
// filings and the people it names.
func (s *Service) renderReports(ctx context.Context, rows []dbgen.ListMessageReportsRow) ([]*chatv1.MessageReport, error) {
	if len(rows) == 0 {
		return nil, nil
	}
	reportIDs := make([]string, len(rows))
	var personIDs []string
	for index, row := range rows {
		report := row.MessageReport
		reportIDs[index] = report.ID
		for _, id := range []*string{report.AuthorID, report.ClosedBy} {
			if id != nil {
				personIDs = append(personIDs, *id)
			}
		}
	}
	filings, err := s.q.ListMessageReportFilings(ctx, reportIDs)
	if err != nil {
		return nil, fmt.Errorf("list filings: %w", err)
	}
	for _, filing := range filings {
		personIDs = append(personIDs, filing.ReporterID)
	}
	people, err := s.resolveAuthors(ctx, personIDs)
	if err != nil {
		return nil, err
	}
	filingsByReport := map[string][]*chatv1.MessageReportFiling{}
	for _, filing := range filings {
		filingsByReport[filing.ReportID] = append(filingsByReport[filing.ReportID], &chatv1.MessageReportFiling{
			Reporter:  authorOrUnknown(people, filing.ReporterID),
			Reason:    chatv1.ReportReason(filing.Reason),
			Note:      filing.Note,
			CreatedAt: timestamppb.New(filing.CreatedAt),
		})
	}

	out := make([]*chatv1.MessageReport, len(rows))
	for index, row := range rows {
		report := row.MessageReport
		item := &chatv1.MessageReport{
			Id: report.ID, SpaceId: report.SpaceID,
			ChannelId: report.ChannelID, ChannelName: row.ChannelName,
			MessageSentAt: timestamppb.New(report.MessageSentAt),
			SnapshotText:  report.SnapshotText, SnapshotFiles: report.SnapshotFiles,
			Status:    chatv1.MessageReportStatus(report.Status),
			Filings:   filingsByReport[report.ID],
			ClosedAt:  pbtime.OrNil(report.ClosedAt),
			CreatedAt: timestamppb.New(report.CreatedAt),
		}
		if report.AuthorID != nil {
			item.Author = authorOrUnknown(people, *report.AuthorID)
		}
		if report.ClosedBy != nil {
			item.ClosedBy = authorOrUnknown(people, *report.ClosedBy)
		}
		// The message as it is now is for someone who can read its
		// channel, with a credential that reads there; current_text is
		// null once it is deleted or swept.
		reads := row.ViewerReads && authctx.CoversSpace(ctx, authctx.MessagesRead, report.SpaceID)
		if reads && row.CurrentText != nil && report.MessageID != nil {
			item.MessageId = *report.MessageID
			current := *row.CurrentText
			if row.CurrentDetails != nil {
				current = eventReportText(current, *row.CurrentDetails)
			}
			if current != report.SnapshotText {
				item.CurrentText = &current
			}
		}
		out[index] = item
	}
	return out, nil
}

// ResolveMessageReport closes an open case: dismissed, or removed with
// the message deleted in the same transaction.
func (s *Service) ResolveMessageReport(ctx context.Context, req *connect.Request[chatv1.ResolveMessageReportRequest]) (*connect.Response[chatv1.ResolveMessageReportResponse], error) {
	outcome := req.Msg.Outcome
	if outcome != chatv1.MessageReportOutcome_MESSAGE_REPORT_OUTCOME_REMOVE &&
		outcome != chatv1.MessageReportOutcome_MESSAGE_REPORT_OUTCOME_DISMISS {
		return nil, apierr.Field(connect.CodeInvalidArgument, "outcome", errors.New("choose to remove the message or dismiss the report"))
	}
	report, err := s.q.GetMessageReport(ctx, req.Msg.ReportId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "report")
	}
	if err := s.requirePermission(ctx, report.SpaceID, authctx.MessagesModerate); err != nil {
		if connect.CodeOf(err) == connect.CodePermissionDenied {
			return nil, errReportNotFound()
		}
		return nil, err
	}
	userID := authctx.UserID(ctx)
	if report.AuthorID != nil && *report.AuthorID == userID {
		return nil, errReportNotFound()
	}
	done := connect.NewResponse(&chatv1.ResolveMessageReportResponse{})
	if report.Status != reportOpen {
		return done, nil
	}
	if outcome == chatv1.MessageReportOutcome_MESSAGE_REPORT_OUTCOME_DISMISS {
		err = s.dismissReport(ctx, report, userID)
	} else {
		err = s.removeReported(ctx, report, userID)
	}
	if err != nil {
		return nil, err
	}
	return done, nil
}

// dismissReport closes a case as dismissed, under the channel row like
// every other write to a case, so a report of the same message joins the
// case before the dismissal or opens a new one after it.
func (s *Service) dismissReport(ctx context.Context, report dbgen.MessageReport, dismissedBy string) error {
	closed := false
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if _, err := qtx.LockChannel(ctx, report.ChannelID); err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
		_, err := qtx.CloseMessageReport(ctx, dbgen.CloseMessageReportParams{
			ID: report.ID, Status: reportDismissed, ClosedBy: dismissedBy,
		})
		// No row: someone closed it in between, which is the same answer.
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("dismiss report: %w", err)
		}
		closed = err == nil
		return nil
	})
	if err != nil {
		return err
	}
	if closed {
		s.publishReportsChanged(ctx, report.SpaceID, reportedAuthor(report))
	}
	return nil
}

// removeReported closes a case as removed and deletes its message, in one
// transaction that takes the channel row first. The space permission is
// the whole gate: unlike DeleteMessage, the moderator need not be in a
// private channel. A case closed in between, or whose message is gone
// already, deletes nothing.
func (s *Service) removeReported(ctx context.Context, report dbgen.MessageReport, removedBy string) error {
	channel, err := s.q.GetChannel(ctx, report.ChannelID)
	if err != nil {
		return apierr.NotFoundOr(err, "report")
	}
	var fileIDs []string
	if report.MessageID != nil {
		if fileIDs, err = s.q.ListAttachmentFileIDsForMessage(ctx, *report.MessageID); err != nil {
			return fmt.Errorf("list attachments: %w", err)
		}
	}
	var (
		msg     messageRow
		deleted bool
		result  tombstoned
	)
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if _, err := qtx.LockChannel(ctx, channel.ID); err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
		closed, err := qtx.CloseMessageReport(ctx, dbgen.CloseMessageReportParams{
			ID: report.ID, Status: reportRemoved, ClosedBy: removedBy,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return errUnchanged
		}
		if err != nil {
			return fmt.Errorf("close report: %w", err)
		}
		if closed.MessageID == nil {
			return nil // swept since it was reported
		}
		msg, err = qtx.GetMessage(ctx, *closed.MessageID)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read message: %w", err)
		}
		if msg.DeletedAt != nil {
			return nil
		}
		deleted = true
		result, err = tombstoneLocked(ctx, qtx, msg, removedBy)
		return err
	})
	if errors.Is(err, errUnchanged) {
		return nil
	}
	if err != nil {
		return err
	}
	if deleted {
		s.deleteMessageFiles(ctx, fileIDs)
		s.publishTombstone(ctx, msg, channel, result)
	}
	s.publishReportsChanged(ctx, report.SpaceID, reportedAuthor(report))
	return nil
}
