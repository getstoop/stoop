package chat_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/events"
)

// activityAdmins lists the active admins straight from the table, as
// auth's ListAdmins would through the adapter in internal/app.
type activityAdmins struct{ pool *pgxpool.Pool }

func (a activityAdmins) ActiveAdminIDs(ctx context.Context) ([]string, error) {
	rows, err := a.pool.Query(ctx,
		`SELECT id::text FROM users WHERE role = 'admin' AND deactivated_at IS NULL AND deleted_at IS NULL ORDER BY id`)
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

// activityDeactivator turns an account off in the table, as auth would.
type activityDeactivator struct{ pool *pgxpool.Pool }

func (d activityDeactivator) DeactivateAccount(ctx context.Context, userID string) error {
	_, err := d.pool.Exec(ctx, `UPDATE users SET deactivated_at = now() WHERE id = $1`, userID)
	return err
}

// personReportsFixture is a server with two active admins (root, rue), a
// deactivated one (gone) and three members (ada, bea, cal).
type personReportsFixture struct {
	t             *testing.T
	pool          *pgxpool.Pool
	bus           *events.InProcBus
	svc           *chat.Service
	root, rue     context.Context
	gone          context.Context
	ada, bea, cal context.Context
}

func newPersonReportsFixture(t *testing.T) *personReportsFixture {
	t.Helper()
	pool, bus, svc := newTestService(t)
	svc.UseUserReportPorts(activityAdmins{pool}, activityDeactivator{pool})
	fixture := &personReportsFixture{
		t: t, pool: pool, bus: bus, svc: svc,
		root: newUser(t, pool, "root", authctx.RoleAdmin),
		rue:  newUser(t, pool, "rue", authctx.RoleAdmin),
		gone: newUser(t, pool, "gone", authctx.RoleAdmin),
		ada:  newUser(t, pool, "ada", authctx.RoleMember),
		bea:  newUser(t, pool, "bea", authctx.RoleMember),
		cal:  newUser(t, pool, "cal", authctx.RoleMember),
	}
	if _, err := pool.Exec(context.Background(), `UPDATE users SET deactivated_at = now() WHERE id = $1`, authctx.UserID(fixture.gone)); err != nil {
		t.Fatal(err)
	}
	return fixture
}

// reportPerson files a report of subject by person and fails the test
// when refused.
func (f *personReportsFixture) reportPerson(person, subject context.Context) {
	f.t.Helper()
	if _, err := f.svc.ReportUser(person, connect.NewRequest(&chatv1.ReportUserRequest{
		UserId: authctx.UserID(subject), Reason: chatv1.ReportReason_REPORT_REASON_SPAM,
	})); err != nil {
		f.t.Fatalf("report a person: %v", err)
	}
}

// userReportItems is the person report items in someone's feed, newest
// first, and the feed's unread count.
func (f *personReportsFixture) userReportItems(person context.Context) ([]*chatv1.ActivityItem, int32) {
	f.t.Helper()
	feed, err := f.svc.ListActivity(person, connect.NewRequest(&chatv1.ListActivityRequest{}))
	if err != nil {
		f.t.Fatalf("list activity: %v", err)
	}
	var items []*chatv1.ActivityItem
	for _, item := range feed.Msg.Items {
		if item.Kind == chatv1.ActivityKind_ACTIVITY_KIND_USER_REPORT {
			items = append(items, item)
		}
	}
	return items, feed.Msg.UnreadCount
}

func (f *personReportsFixture) own(person context.Context) *events.Subscription {
	sub := f.bus.Subscribe(events.UserTopic(authctx.UserID(person)))
	f.t.Cleanup(sub.Close)
	return sub
}

// userReportsHeard empties a subscription and returns the person report
// items it was sent as activity_item_created.
func userReportsHeard(sub *events.Subscription) []*chatv1.ActivityItem {
	var heard []*chatv1.ActivityItem
	for {
		select {
		case ev := <-sub.Events():
			if item := ev.GetActivityItemCreated().GetItem(); item.GetKind() == chatv1.ActivityKind_ACTIVITY_KIND_USER_REPORT {
				heard = append(heard, item)
			}
		default:
			return heard
		}
	}
}

func (f *personReportsFixture) expectItems(after string, want map[string]int, people map[string]context.Context) {
	f.t.Helper()
	for name, person := range people {
		items, _ := f.userReportItems(person)
		if len(items) != want[name] {
			f.t.Errorf("after %s, %s holds %d person report items, want %d", after, name, len(items), want[name])
		}
	}
}

// openCase is the id of the open case about subject.
func (f *personReportsFixture) openCase(subject context.Context) string {
	f.t.Helper()
	var id string
	if err := f.pool.QueryRow(context.Background(),
		`SELECT id::text FROM user_reports WHERE subject_id = $1 AND status = 1`, authctx.UserID(subject)).Scan(&id); err != nil {
		f.t.Fatalf("open case: %v", err)
	}
	return id
}

// A report of a person gives each active server admin one item that names
// the reporter and nothing else: no space, channel, message or preview.
// The reporter, the person reported, members and a deactivated admin get
// nothing; an admin who reports, or is reported, gets nothing for that
// case.
func TestUserReportActivityRecipients(t *testing.T) {
	fixture := newPersonReportsFixture(t)
	people := map[string]context.Context{
		"root": fixture.root, "rue": fixture.rue, "a deactivated admin": fixture.gone,
		"the reporter": fixture.ada, "the person reported": fixture.bea, "a member": fixture.cal,
	}
	subs := map[string]*events.Subscription{}
	for name, person := range people {
		subs[name] = fixture.own(person)
	}

	fixture.reportPerson(fixture.ada, fixture.bea)
	admins := map[string]int{"root": 1, "rue": 1}
	fixture.expectItems("a report", admins, people)
	for name, sub := range subs {
		if heard := userReportsHeard(sub); len(heard) != admins[name] {
			t.Errorf("%s heard %d person report items, want %d", name, len(heard), admins[name])
		}
	}

	items, unread := fixture.userReportItems(fixture.root)
	if len(items) != 1 {
		t.Fatalf("root's items: %+v", items)
	}
	item := items[0]
	if item.SpaceId != "" || item.ChannelId != "" || item.MessageId != "" || item.ThreadRootId != "" || item.Preview != "" {
		t.Errorf("the item points somewhere or carries text: %+v", item)
	}
	if item.Actor.GetUsername() != "ada" || item.ReadAt != nil || item.Muted || unread != 1 {
		t.Errorf("the item: actor %q, read %v, muted %v, unread count %d", item.Actor.GetUsername(), item.ReadAt, item.Muted, unread)
	}

	// An admin who reports gets no item for their own report; one who is
	// reported hears nothing of the case about them.
	fixture.reportPerson(fixture.rue, fixture.cal)
	fixture.reportPerson(fixture.ada, fixture.rue)
	fixture.expectItems("an admin reporting and being reported", map[string]int{"root": 3, "rue": 1}, people)
}

// One item per case per admin. A later filing by someone else refreshes
// the unread item where it is, under the same id, with no second
// activity_item_created (so no second push); the same person reporting
// again does nothing; and an item already read is left as it is.
func TestUserReportActivityRefresh(t *testing.T) {
	fixture := newPersonReportsFixture(t)
	root := fixture.own(fixture.root)

	fixture.reportPerson(fixture.ada, fixture.bea)
	first, _ := fixture.userReportItems(fixture.root)
	if len(first) != 1 || len(userReportsHeard(root)) != 1 {
		t.Fatalf("the first filing: %+v", first)
	}

	fixture.reportPerson(fixture.ada, fixture.bea)
	if again, _ := fixture.userReportItems(fixture.root); len(again) != 1 || again[0].Actor.GetUsername() != "ada" ||
		!again[0].CreatedAt.AsTime().Equal(first[0].CreatedAt.AsTime()) {
		t.Errorf("the same person reporting again changed the item: %+v", again)
	}

	fixture.reportPerson(fixture.cal, fixture.bea)
	refreshed, unread := fixture.userReportItems(fixture.root)
	if len(refreshed) != 1 || unread != 1 {
		t.Fatalf("after a second filing root holds %d items, unread count %d", len(refreshed), unread)
	}
	if refreshed[0].Id != first[0].Id || refreshed[0].Actor.GetUsername() != "cal" ||
		!refreshed[0].CreatedAt.AsTime().After(first[0].CreatedAt.AsTime()) || refreshed[0].ReadAt != nil {
		t.Errorf("the refreshed item: %+v (was %+v)", refreshed[0], first[0])
	}
	if heard := userReportsHeard(root); len(heard) != 0 {
		t.Errorf("a later filing sent %d activity_item_created, want none", len(heard))
	}

	read, err := fixture.svc.MarkActivityRead(fixture.root, connect.NewRequest(&chatv1.MarkActivityReadRequest{Ids: []string{refreshed[0].Id}}))
	if err != nil || read.Msg.UnreadCount != 0 {
		t.Fatalf("mark read: %v, unread count %d", err, read.Msg.GetUnreadCount())
	}
	dee := newUser(t, fixture.pool, "dee", authctx.RoleMember)
	fixture.reportPerson(dee, fixture.bea)
	after, unread := fixture.userReportItems(fixture.root)
	if len(after) != 1 || unread != 0 || after[0].ReadAt == nil || after[0].Actor.GetUsername() != "cal" {
		t.Errorf("a filing after the item was read: %+v, unread count %d", after, unread)
	}
}

// Closing a case, either way, deletes every admin's item for it, read or
// not, and leaves the items of other cases; so does the case going with
// the account it was about. A new report after a close is a new case and
// a new item.
func TestUserReportActivityGoesWhenTheCaseCloses(t *testing.T) {
	fixture := newPersonReportsFixture(t)
	people := map[string]context.Context{"root": fixture.root, "rue": fixture.rue}
	fixture.reportPerson(fixture.ada, fixture.bea)
	fixture.reportPerson(fixture.ada, fixture.cal)
	fixture.expectItems("two reports", map[string]int{"root": 2, "rue": 2}, people)
	if _, err := fixture.svc.MarkActivityRead(fixture.rue, connect.NewRequest(&chatv1.MarkActivityReadRequest{All: true})); err != nil {
		t.Fatal(err)
	}

	resolve := func(subject context.Context, outcome chatv1.UserReportOutcome) {
		t.Helper()
		if _, err := fixture.svc.ResolveUserReport(fixture.root, connect.NewRequest(&chatv1.ResolveUserReportRequest{
			ReportId: fixture.openCase(subject), Outcome: outcome,
		})); err != nil {
			t.Fatalf("resolve: %v", err)
		}
	}
	resolve(fixture.bea, chatv1.UserReportOutcome_USER_REPORT_OUTCOME_DISMISS)
	fixture.expectItems("a dismissal", map[string]int{"root": 1, "rue": 1}, people)
	if _, unread := fixture.userReportItems(fixture.root); unread != 1 {
		t.Errorf("root's unread count after a dismissal = %d, want 1", unread)
	}
	resolve(fixture.cal, chatv1.UserReportOutcome_USER_REPORT_OUTCOME_DEACTIVATE)
	fixture.expectItems("a deactivation", map[string]int{"root": 0, "rue": 0}, people)
	if _, unread := fixture.userReportItems(fixture.root); unread != 0 {
		t.Errorf("root's unread count after both closed = %d, want 0", unread)
	}

	sub := fixture.own(fixture.root)
	fixture.reportPerson(fixture.ada, fixture.bea)
	fixture.expectItems("a report after the dismissal", map[string]int{"root": 1, "rue": 1}, people)
	if heard := userReportsHeard(sub); len(heard) != 1 {
		t.Errorf("a new case after a close sent %d items, want 1", len(heard))
	}
	if _, err := fixture.pool.Exec(context.Background(), `DELETE FROM user_reports WHERE subject_id = $1`, authctx.UserID(fixture.bea)); err != nil {
		t.Fatal(err)
	}
	fixture.expectItems("the case deleted", map[string]int{"root": 0, "rue": 0}, people)

	// An account deleted takes the cases about it, and their items.
	eve := newUser(t, fixture.pool, "eve", authctx.RoleMember)
	fixture.reportPerson(fixture.ada, eve)
	fixture.expectItems("a report of eve", map[string]int{"root": 1, "rue": 1}, people)
	if _, err := fixture.svc.RemovePerson(context.Background(), authctx.UserID(eve), ""); err != nil {
		t.Fatalf("remove person: %v", err)
	}
	fixture.expectItems("eve's account deleted", map[string]int{"root": 0, "rue": 0}, people)
	if _, unread := fixture.userReportItems(fixture.root); unread != 0 {
		t.Errorf("root's unread count after the account went = %d, want 0", unread)
	}
}

// A block between an admin and the reporter leaves the item, made before
// or after: an admin hears of a report whoever filed it.
func TestUserReportActivityIgnoresBlocks(t *testing.T) {
	fixture := newPersonReportsFixture(t)
	if _, err := fixture.svc.BlockUser(fixture.root, connect.NewRequest(&chatv1.BlockUserRequest{UserId: authctx.UserID(fixture.ada)})); err != nil {
		t.Fatalf("block: %v", err)
	}
	fixture.reportPerson(fixture.ada, fixture.bea)
	if items, _ := fixture.userReportItems(fixture.root); len(items) != 1 {
		t.Errorf("an admin who blocked the reporter holds %d items, want 1", len(items))
	}
	if _, err := fixture.svc.BlockUser(fixture.rue, connect.NewRequest(&chatv1.BlockUserRequest{UserId: authctx.UserID(fixture.ada)})); err != nil {
		t.Fatalf("block: %v", err)
	}
	if items, _ := fixture.userReportItems(fixture.rue); len(items) != 1 {
		t.Errorf("a block made after the report left %d items, want 1", len(items))
	}
}

// A person report item is shown only while its holder is a server admin
// whose credential covers instance.users.manage: the feed, its count and
// what push asks all leave it out otherwise, with nothing deleted.
func TestUserReportActivityNeedsAnAdminToRead(t *testing.T) {
	fixture := newPersonReportsFixture(t)
	ctx := context.Background()
	fixture.reportPerson(fixture.ada, fixture.bea)
	pending := func(person context.Context, itemID string) bool {
		t.Helper()
		item, err := fixture.svc.PendingActivity(ctx, authctx.UserID(person), itemID)
		if err != nil {
			t.Fatalf("pending activity: %v", err)
		}
		return item != nil
	}
	shown := func(who string, person context.Context, want int) {
		t.Helper()
		items, unread := fixture.userReportItems(person)
		if len(items) != want || int(unread) != want {
			t.Errorf("%s is shown %d person report items, unread count %d, want %d", who, len(items), unread, want)
		}
	}

	theirs, _ := fixture.userReportItems(fixture.rue)
	if len(theirs) != 1 || !pending(fixture.rue, theirs[0].Id) {
		t.Fatalf("rue's item: %+v", theirs)
	}
	pushed, err := fixture.svc.PendingActivity(ctx, authctx.UserID(fixture.rue), theirs[0].Id)
	if err != nil || pushed.GetKind() != chatv1.ActivityKind_ACTIVITY_KIND_USER_REPORT || pushed.GetPreview() != "" ||
		pushed.GetSpaceId() != "" || pushed.GetActor().GetUsername() != "ada" {
		t.Errorf("what push is given: %+v, %v", pushed, err)
	}

	// Stepped down: the row is there, unseen and not pushed.
	if _, err := fixture.pool.Exec(ctx, `UPDATE users SET role = 'member' WHERE id = $1`, authctx.UserID(fixture.rue)); err != nil {
		t.Fatal(err)
	}
	demoted := authctx.WithIdentity(ctx, authctx.Identity{UserID: authctx.UserID(fixture.rue), Role: authctx.RoleMember})
	shown("a former server admin", demoted, 0)
	if pending(fixture.rue, theirs[0].Id) {
		t.Error("a former server admin's item is still pending for push")
	}
	read, err := fixture.svc.MarkActivityRead(demoted, connect.NewRequest(&chatv1.MarkActivityReadRequest{}))
	if err != nil || read.Msg.UnreadCount != 0 {
		t.Errorf("their unread count from MarkActivityRead = %d (%v)", read.Msg.GetUnreadCount(), err)
	}

	// Deactivated: push sends nothing.
	rootItems, _ := fixture.userReportItems(fixture.root)
	if len(rootItems) != 1 {
		t.Fatalf("root's items: %+v", rootItems)
	}
	if _, err := fixture.pool.Exec(ctx, `UPDATE users SET deactivated_at = now() WHERE id = $1`, authctx.UserID(fixture.root)); err != nil {
		t.Fatal(err)
	}
	if pending(fixture.root, rootItems[0].Id) {
		t.Error("a deactivated admin's item is still pending for push")
	}

	// An admin's own tokens: one without instance.users.manage sees no
	// person report item; one with it does.
	token := func(grants ...authctx.Action) context.Context {
		return authctx.WithIdentity(ctx, authctx.Identity{
			UserID: authctx.UserID(fixture.root), Role: authctx.RoleAdmin,
			Credential: authctx.Credential{ID: "token", Kind: authctx.CredentialPersonalToken, Grants: grants},
		})
	}
	reads := []authctx.Action{authctx.ActivityRead, authctx.MessagesRead, authctx.DMsRead}
	shown("a read-only token of an admin's", token(reads...), 0)
	shown("a token with instance.users.manage", token(append(reads, authctx.InstanceUsersManage)...), 1)
	shown("the admin signed in", fixture.root, 1)
}
