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

// A person report's activity: one item per open case for each active
// server admin, less whoever filed the report and whoever it is about.
// It names the reporter and nothing else: no space, channel or message,
// no preview, and never the person reported, so their name never sits in
// a device's notification store. An admin opens Reports to see whom.
//
// It is written here and not through notify, as a message report's is
// (report_activity.go): an admin who blocked the reporter still hears,
// and no mute silences it. Do not disturb holds the push and the banner
// as it does for any item.
//
// The first filing an admin hears of is a new item, announced with
// activity_item_created, which push hears too. A later filing by someone
// else refreshes the item while it is unread (the newest reporter and
// time, the same id) with no event of its own, so nothing is pushed
// twice; clients fetch the feed again on user_reports_changed, which
// every filing sends. Closing the case deletes its items in the closing
// statement (CloseUserReport), and the foreign key takes them when the
// case goes (the retention sweep, an account deleted).
//
// The feed shows an item while its holder is an active server admin and
// their credential covers instance.users.manage (userReportReader), so
// an admin who steps down stops seeing theirs with nothing to clean up.
// docs/architecture/messaging.md → Report activity.

// userReportReader is what the feed's queries are told about the caller,
// to admit person report items: whether they are a server admin whose
// credential covers instance.users.manage, as ListUserReports requires.
// A deactivated account has no credential to ask with.
func userReportReader(ctx context.Context) bool {
	return authctx.Allows(ctx, authctx.InstanceUsersManage)
}

// recordUserReportActivity writes a filing's activity inside the
// filing's own transaction, which holds the case row, so it is ordered
// against another filing and against the case closing. admins is who
// hears, the reporter and the person reported already left out. It
// returns the items it created, for publishUserReportActivity once the
// transaction has committed.
func recordUserReportActivity(ctx context.Context, qtx *dbgen.Queries, reportID, reporterID string, admins []string) ([]dbgen.ActivityItem, error) {
	if len(admins) == 0 {
		return nil, nil
	}
	if err := qtx.RefreshUserReportActivityItems(ctx, dbgen.RefreshUserReportActivityItemsParams{
		UserReportID: reportID, UserIds: admins, ActorID: reporterID,
	}); err != nil {
		return nil, fmt.Errorf("refresh person report activity: %w", err)
	}
	ids := make([]string, len(admins))
	for index := range admins {
		ids[index] = rowid.New()
	}
	created, err := qtx.CreateUserReportActivityItems(ctx, dbgen.CreateUserReportActivityItemsParams{
		Ids: ids, UserIds: admins, UserReportID: reportID, ActorID: reporterID,
	})
	if err != nil {
		return nil, fmt.Errorf("create person report activity: %w", err)
	}
	return created, nil
}

// publishUserReportActivity delivers a case's new items live, each as the
// feed shows it: the reporter, no preview. The report is saved by now, so
// a failure here is logged and the report still succeeds: the item is in
// the feed on its next fetch. The recipients were listed before the
// transaction, so they are checked again here: someone who stopped being
// an admin in between is sent nothing (their row is one the feed never
// shows). A change landing after this check is not ordered against the
// publish.
func (s *Service) publishUserReportActivity(ctx context.Context, subjectID string, items []dbgen.ActivityItem) {
	if len(items) == 0 {
		return
	}
	admins, err := s.UserReportAdmins(ctx, subjectID)
	if err != nil {
		slog.Default().Warn("activity: could not publish a person report's items", "err", err)
		return
	}
	items = slices.DeleteFunc(slices.Clone(items), func(item dbgen.ActivityItem) bool {
		return !slices.Contains(admins, item.UserID)
	})
	rows := make([]dbgen.ListActivityRow, len(items))
	for index, item := range items {
		rows[index] = dbgen.ListActivityRow{ActivityItem: item}
	}
	rendered, err := s.renderActivity(ctx, rows)
	if err != nil {
		slog.Default().Warn("activity: could not publish a person report's items", "err", err)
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
