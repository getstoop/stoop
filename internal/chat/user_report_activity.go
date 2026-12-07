package chat

import (
	"context"
	"fmt"

	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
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
	return authctx.IsAdmin(ctx) && authctx.Covers(ctx, authctx.InstanceUsersManage)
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
