package chat

import (
	"context"
	"fmt"
	"log/slog"
	"slices"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
)

// A report's activity: one item per open case for each moderator of its
// space, less whoever filed the report and whoever wrote the message. It
// names the space and the reporter and previews the case's copy of the
// message; it carries no channel and no message id, so a moderator
// outside a private channel gets no pointer into it.
//
// It is written here and not through notify, whose rules are about
// reading a channel: a moderator who blocked the reporter still hears,
// channel membership is not required, and no mute silences it. Do not
// disturb holds the push and the banner as it does for any item.
//
// The first filing a moderator hears of is a new item, announced with
// activity_item_created, which push hears too. A later filing by someone
// else refreshes the item while it is unread (the newest reporter and
// time, the same id) with no event of its own, so nothing is pushed
// twice; clients fetch the feed again on reports_changed, which every
// filing sends. A moderator who filed it themselves keeps the item an
// earlier filing gave them, untouched. Closing the case deletes its
// items in the closing statement (CloseMessageReport,
// CloseReportsOfDeletedMessages), and the foreign key takes them when the
// case goes with its channel or space.
// docs/architecture/messaging.md → Reports.

// reportReader is what the feed's queries are told about the caller, to
// admit report items: whether the credential covers messages.moderate,
// as ListMessageReports requires, and whether the caller is a server
// admin, who moderates any space they have joined. Whether they still
// moderate the item's space is the queries' own check (ListActivity), so
// an item outlives neither the role nor the membership, whatever missed
// deleting it.
func reportReader(ctx context.Context) (readsReports, serverAdmin bool) {
	return authctx.Covers(ctx, authctx.MessagesModerate), authctx.IsAdmin(ctx)
}

// recordReportActivity writes a filing's activity inside the report's own
// transaction, which holds the channel row, so it is ordered against
// another filing and against the case closing. It returns the items it
// created, for publishReportActivity once the transaction has committed.
func recordReportActivity(ctx context.Context, qtx *dbgen.Queries, reportID, spaceID, reporterID string, moderators []string) ([]dbgen.ActivityItem, error) {
	if len(moderators) == 0 {
		return nil, nil
	}
	if err := qtx.RefreshReportActivityItems(ctx, dbgen.RefreshReportActivityItemsParams{
		ReportID: reportID, UserIds: moderators, ActorID: reporterID,
	}); err != nil {
		return nil, fmt.Errorf("refresh report activity: %w", err)
	}
	ids := make([]string, len(moderators))
	for index := range moderators {
		ids[index] = rowid.New()
	}
	created, err := qtx.CreateReportActivityItems(ctx, dbgen.CreateReportActivityItemsParams{
		Ids: ids, UserIds: moderators, SpaceID: spaceID, ReportID: reportID, ActorID: reporterID,
	})
	if err != nil {
		return nil, fmt.Errorf("create report activity: %w", err)
	}
	return created, nil
}

// publishReportActivity delivers a case's new items live, each as the
// feed shows it: previewed from the case's copy of the message
// (snapshotText, snapshotFiles), never from the message as it reads now. The report is saved by now, so a failure here is logged
// and the report still succeeds: the item is in the feed on its next
// fetch. The recipients were listed before the transaction, so they are
// checked again here: someone who stopped moderating the space in between
// is sent nothing (their row is one the feed never shows). A change
// landing after this check is not ordered against the publish.
func (s *Service) publishReportActivity(ctx context.Context, spaceID string, items []dbgen.ActivityItem, snapshotText string, snapshotFiles []string) {
	if len(items) == 0 {
		return
	}
	moderators, err := s.ReportModerators(ctx, spaceID)
	if err != nil {
		slog.Default().Warn("activity: could not publish a report's items", "err", err)
		return
	}
	items = slices.DeleteFunc(slices.Clone(items), func(item dbgen.ActivityItem) bool {
		return !slices.Contains(moderators, item.UserID)
	})
	firstFile := ""
	if len(snapshotFiles) > 0 {
		firstFile = snapshotFiles[0]
	}
	rows := make([]dbgen.ListActivityRow, len(items))
	for index, item := range items {
		rows[index] = dbgen.ListActivityRow{ActivityItem: item, ReportText: &snapshotText, ReportFirstFile: firstFile}
	}
	rendered, err := s.renderActivity(ctx, rows)
	if err != nil {
		slog.Default().Warn("activity: could not publish a report's items", "err", err)
		return
	}
	for index, item := range items {
		s.bus.Publish(events.UserTopic(item.UserID), events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_ActivityItemCreated{
				ActivityItemCreated: &realtimev1.ActivityItemCreated{Item: rendered[index], UserId: item.UserID},
			},
		}))
	}
}

// dropReportActivityUnlessModerator deletes a person's report items for a
// space once they no longer moderate it (a role taken away): each
// previews a message they may have no way to read. Someone still among
// ReportModerators keeps theirs. Leaving the space deletes them in
// removeMember. This is tidying: the feed's queries already leave out an
// item whose holder does not moderate its space.
func (s *Service) dropReportActivityUnlessModerator(ctx context.Context, spaceID, userID string) error {
	moderators, err := s.ReportModerators(ctx, spaceID)
	if err != nil {
		return err
	}
	if slices.Contains(moderators, userID) {
		return nil
	}
	if err := s.q.DeleteReportActivityForSpace(ctx, dbgen.DeleteReportActivityForSpaceParams{UserID: userID, SpaceID: spaceID}); err != nil {
		return fmt.Errorf("drop report activity: %w", err)
	}
	return nil
}
