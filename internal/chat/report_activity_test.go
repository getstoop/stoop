package chat_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/events"
)

// reportItems is the report items in a person's Activity feed, newest
// first, and the feed's unread count.
func reportItems(t *testing.T, svc *chat.Service, person context.Context) ([]*chatv1.ActivityItem, int32) {
	t.Helper()
	feed, err := svc.ListActivity(person, connect.NewRequest(&chatv1.ListActivityRequest{}))
	if err != nil {
		t.Fatalf("list activity: %v", err)
	}
	var reports []*chatv1.ActivityItem
	for _, item := range feed.Msg.Items {
		if item.Kind == chatv1.ActivityKind_ACTIVITY_KIND_REPORT {
			reports = append(reports, item)
		}
	}
	return reports, feed.Msg.UnreadCount
}

// reportsHeard empties a subscription and returns the report items it
// was sent as activity_item_created.
func reportsHeard(sub *events.Subscription) []*chatv1.ActivityItem {
	var heard []*chatv1.ActivityItem
	for {
		select {
		case ev := <-sub.Events():
			created := ev.GetActivityItemCreated()
			if created.GetItem().GetKind() == chatv1.ActivityKind_ACTIVITY_KIND_REPORT {
				heard = append(heard, created.Item)
			}
		default:
			return heard
		}
	}
}

func (f *reportsFixture) own(person context.Context) *events.Subscription {
	sub := f.bus.Subscribe(events.UserTopic(authctx.UserID(person)))
	f.t.Cleanup(sub.Close)
	return sub
}

// expectReportItems checks how many report items each person holds.
func (f *reportsFixture) expectReportItems(after string, want map[string]int, people map[string]context.Context) {
	f.t.Helper()
	for name, person := range people {
		items, _ := reportItems(f.t, f.svc, person)
		if len(items) != want[name] {
			f.t.Errorf("after %s, %s holds %d report items, want %d", after, name, len(items), want[name])
		}
	}
}

// A report gives each moderator of the space one item that names the
// space and the reporter and points at no channel or message. The
// reporter, the author, other members and a server admin who has not
// joined get nothing; one who has joined gets it.
func TestReportActivityRecipients(t *testing.T) {
	fixture := newReportsFixture(t)
	joined := newUser(t, fixture.pool, "root", authctx.RoleAdmin)
	outside := newUser(t, fixture.pool, "root2", authctx.RoleAdmin)
	if _, err := fixture.svc.JoinSpace(joined, connect.NewRequest(&chatv1.JoinSpaceRequest{SpaceId: fixture.spaceID})); err != nil {
		t.Fatalf("join: %v", err)
	}
	people := map[string]context.Context{
		"the owner": fixture.owner, "an admin": fixture.dee, "a server admin who joined": joined,
		"the reporter": fixture.ada, "the author": fixture.bea, "a member": fixture.cal,
		"a server admin who has not joined": outside,
	}
	subs := map[string]*events.Subscription{}
	for name, person := range people {
		subs[name] = fixture.own(person)
	}

	messageID := fixture.send(fixture.bea, "buy my coins", "")
	fixture.mustReport(fixture.ada, messageID)

	moderators := map[string]int{"the owner": 1, "an admin": 1, "a server admin who joined": 1}
	fixture.expectReportItems("a report", moderators, people)
	for name, sub := range subs {
		heard := reportsHeard(sub)
		if len(heard) != moderators[name] {
			t.Errorf("%s heard %d report items, want %d", name, len(heard), moderators[name])
		}
	}

	items, unread := reportItems(t, fixture.svc, fixture.owner)
	if len(items) != 1 {
		t.Fatalf("the owner's report items: %d", len(items))
	}
	item := items[0]
	if item.SpaceId != fixture.spaceID || item.ChannelId != "" || item.MessageId != "" || item.ThreadRootId != "" {
		t.Errorf("the item points at space %q channel %q message %q thread %q, want the space alone",
			item.SpaceId, item.ChannelId, item.MessageId, item.ThreadRootId)
	}
	if item.Actor.GetUsername() != "ada" || item.Preview != "buy my coins" || item.ReadAt != nil || item.Muted || unread != 1 {
		t.Errorf("the item: actor %q, preview %q, read %v, muted %v, unread count %d",
			item.Actor.GetUsername(), item.Preview, item.ReadAt, item.Muted, unread)
	}

	// A moderator who wrote the message hears nothing of its case, and
	// one who reports a message gets no item for their own report.
	fixture.mustReport(fixture.ada, fixture.send(fixture.dee, "an admin's joke", ""))
	fixture.mustReport(fixture.dee, fixture.send(fixture.cal, "more coins", ""))
	fixture.expectReportItems("an admin being reported and reporting", map[string]int{
		"the owner": 3, "an admin": 1, "a server admin who joined": 3,
	}, people)
}

// A reply's report carries no thread either, and a message with only a
// file is previewed by the file's name as the case copied it.
func TestReportActivityOfAReplyPointsNowhere(t *testing.T) {
	fixture := newReportsFixture(t)
	root := fixture.send(fixture.bea, "a root", "")
	fixture.mustReport(fixture.ada, fixture.send(fixture.bea, "a rude reply", root))
	items, _ := reportItems(t, fixture.svc, fixture.owner)
	if len(items) != 1 || items[0].ThreadRootId != "" || items[0].MessageId != "" || items[0].ChannelId != "" || items[0].Preview != "a rude reply" {
		t.Fatalf("the reply's item: %+v", items)
	}
}

// A moderator outside a private channel gets the item, with a preview of
// the one message reported and no pointer into the channel.
func TestReportActivityFromAPrivateChannel(t *testing.T) {
	fixture := newPrivateFixture(t)
	fixture.add(t, fixture.cal)
	messageID := fixture.send(t, fixture.bea, "the plan is off", "")
	sub := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(fixture.owner)))
	defer sub.Close()
	if _, err := fixture.svc.ReportMessage(fixture.cal, connect.NewRequest(&chatv1.ReportMessageRequest{
		MessageId: messageID, Reason: chatv1.ReportReason_REPORT_REASON_SPAM,
	})); err != nil {
		t.Fatalf("report: %v", err)
	}
	items, unread := reportItems(t, fixture.svc, fixture.owner)
	if len(items) != 1 || unread != 1 {
		t.Fatalf("the owner holds %d report items, unread count %d", len(items), unread)
	}
	heard := reportsHeard(sub)
	if len(heard) != 1 {
		t.Fatalf("the owner heard %d report items", len(heard))
	}
	for name, item := range map[string]*chatv1.ActivityItem{"listed": items[0], "heard": heard[0]} {
		if item.ChannelId != "" || item.MessageId != "" || item.ThreadRootId != "" {
			t.Errorf("the %s item points into the channel: %+v", name, item)
		}
		if item.SpaceId != fixture.spaceID || item.Preview != "the plan is off" || item.Actor.GetUsername() != "cal" {
			t.Errorf("the %s item: %+v", name, item)
		}
	}
	// An edit since is for the people in the channel: the preview stays
	// the copy.
	if _, err := fixture.svc.EditMessage(fixture.bea, connect.NewRequest(&chatv1.EditMessageRequest{MessageId: messageID, Content: "the plan is back on"})); err != nil {
		t.Fatal(err)
	}
	if items, _ := reportItems(t, fixture.svc, fixture.owner); len(items) != 1 || items[0].Preview != "the plan is off" {
		t.Errorf("after an edit: %+v", items)
	}
}

// A moderator who blocked the reporter still gets the item, a block made
// afterwards leaves it, and a muted space does not mute it.
func TestReportActivityIgnoresBlocksAndMutes(t *testing.T) {
	fixture := newReportsFixture(t)
	block := func(person, blocked context.Context) {
		t.Helper()
		if _, err := fixture.svc.BlockUser(person, connect.NewRequest(&chatv1.BlockUserRequest{UserId: authctx.UserID(blocked)})); err != nil {
			t.Fatalf("block: %v", err)
		}
	}
	block(fixture.owner, fixture.ada)
	if _, err := fixture.svc.SetSpaceMuted(fixture.owner, connect.NewRequest(&chatv1.SetSpaceMutedRequest{SpaceId: fixture.spaceID, Muted: true})); err != nil {
		t.Fatalf("mute: %v", err)
	}
	sub := fixture.own(fixture.owner)
	fixture.mustReport(fixture.ada, fixture.send(fixture.bea, "buy my coins", ""))
	items, unread := reportItems(t, fixture.svc, fixture.owner)
	if len(items) != 1 || unread != 1 || items[0].Muted {
		t.Fatalf("a moderator who blocked the reporter and muted the space holds %d items (unread %d): %+v", len(items), unread, items)
	}
	if heard := reportsHeard(sub); len(heard) != 1 || heard[0].Muted {
		t.Errorf("they heard %+v", heard)
	}
	block(fixture.dee, fixture.ada)
	if items, _ := reportItems(t, fixture.svc, fixture.dee); len(items) != 1 {
		t.Errorf("a block made after the report left %d items, want 1", len(items))
	}
}

// One item per case per moderator. A later filing by someone else
// refreshes the unread item where it is, under the same id, with no
// second activity_item_created (so no second push); the same person
// reporting again does nothing; a moderator's own filing leaves the item
// an earlier one gave them; and an item already read is left as it is.
func TestReportActivityRefresh(t *testing.T) {
	fixture := newReportsFixture(t)
	owner, dee := fixture.own(fixture.owner), fixture.own(fixture.dee)
	messageID := fixture.send(fixture.bea, "buy my coins", "")

	fixture.mustReport(fixture.ada, messageID)
	first, _ := reportItems(t, fixture.svc, fixture.owner)
	if len(first) != 1 || len(reportsHeard(owner)) != 1 || len(reportsHeard(dee)) != 1 {
		t.Fatalf("the first filing: %d items", len(first))
	}

	fixture.mustReport(fixture.ada, messageID)
	if again, _ := reportItems(t, fixture.svc, fixture.owner); len(again) != 1 || again[0].Actor.GetUsername() != "ada" ||
		!again[0].CreatedAt.AsTime().Equal(first[0].CreatedAt.AsTime()) {
		t.Errorf("the same person reporting again changed the item: %+v", again)
	}

	// An admin reports it too: the owner's item is refreshed, the
	// admin's own stays as the first filing left it.
	fixture.mustReport(fixture.dee, messageID)
	refreshed, unread := reportItems(t, fixture.svc, fixture.owner)
	if len(refreshed) != 1 || unread != 1 {
		t.Fatalf("after a second filing the owner holds %d items, unread count %d", len(refreshed), unread)
	}
	if refreshed[0].Id != first[0].Id || refreshed[0].Actor.GetUsername() != "dee" || refreshed[0].Preview != "buy my coins" ||
		!refreshed[0].CreatedAt.AsTime().After(first[0].CreatedAt.AsTime()) || refreshed[0].ReadAt != nil {
		t.Errorf("the refreshed item: %+v (was %+v)", refreshed[0], first[0])
	}
	if theirs, _ := reportItems(t, fixture.svc, fixture.dee); len(theirs) != 1 || theirs[0].Actor.GetUsername() != "ada" {
		t.Errorf("the admin's own item after reporting: %+v", theirs)
	}
	if heard := append(reportsHeard(owner), reportsHeard(dee)...); len(heard) != 0 {
		t.Errorf("a later filing sent %d activity_item_created, want none", len(heard))
	}

	// Read, then reported once more: the item stays read and as it was.
	read, err := fixture.svc.MarkActivityRead(fixture.owner, connect.NewRequest(&chatv1.MarkActivityReadRequest{Ids: []string{refreshed[0].Id}}))
	if err != nil || read.Msg.UnreadCount != 0 {
		t.Fatalf("mark read: %v, unread count %d", err, read.Msg.GetUnreadCount())
	}
	fixture.mustReport(fixture.cal, messageID)
	after, unread := reportItems(t, fixture.svc, fixture.owner)
	if len(after) != 1 || unread != 0 || after[0].ReadAt == nil || after[0].Actor.GetUsername() != "dee" {
		t.Errorf("a filing after the item was read: %+v, unread count %d", after, unread)
	}
	if theirs, _ := reportItems(t, fixture.svc, fixture.dee); len(theirs) != 1 || theirs[0].Actor.GetUsername() != "cal" {
		t.Errorf("the admin's unread item after a third filing: %+v", theirs)
	}
	if heard := append(reportsHeard(owner), reportsHeard(dee)...); len(heard) != 0 {
		t.Errorf("a third filing sent %d activity_item_created, want none", len(heard))
	}
}

// Every way a case closes deletes every moderator's item for it, read or
// not, and leaves the items of other cases.
func TestReportActivityGoesWhenTheCaseCloses(t *testing.T) {
	fixture := newReportsFixture(t)
	moderators := map[string]context.Context{"the owner": fixture.owner, "an admin": fixture.dee}
	both := func(count int) map[string]int { return map[string]int{"the owner": count, "an admin": count} }
	// Another case, open throughout.
	fixture.mustReport(fixture.ada, fixture.send(fixture.cal, "kept", ""))

	openCase := func(content, threadRootID string) string {
		t.Helper()
		messageID := fixture.send(fixture.bea, content, threadRootID)
		fixture.mustReport(fixture.ada, messageID)
		fixture.expectReportItems("reporting "+content, both(2), moderators)
		return messageID
	}
	reportOf := func(content string) string {
		t.Helper()
		for _, report := range fixture.list(fixture.owner, false) {
			if report.SnapshotText == content {
				return report.Id
			}
		}
		t.Fatalf("no open case for %q", content)
		return ""
	}
	deleteMessage := func(person context.Context, messageID string) {
		t.Helper()
		if _, err := fixture.svc.DeleteMessage(person, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: messageID})); err != nil {
			t.Fatalf("delete: %v", err)
		}
	}

	openCase("dismissed", "")
	// Read by one of them first: a read item goes too.
	items, _ := reportItems(t, fixture.svc, fixture.dee)
	if _, err := fixture.svc.MarkActivityRead(fixture.dee, connect.NewRequest(&chatv1.MarkActivityReadRequest{Ids: []string{items[0].Id}})); err != nil {
		t.Fatal(err)
	}
	if err := fixture.resolve(fixture.owner, reportOf("dismissed"), dismiss); err != nil {
		t.Fatal(err)
	}
	fixture.expectReportItems("a dismissal", both(1), moderators)

	openCase("removed", "")
	if err := fixture.resolve(fixture.dee, reportOf("removed"), remove); err != nil {
		t.Fatal(err)
	}
	fixture.expectReportItems("a removal", both(1), moderators)

	deleteMessage(fixture.bea, openCase("deleted by its author", ""))
	fixture.expectReportItems("the author deleting it", both(1), moderators)

	deleteMessage(fixture.owner, openCase("deleted by a moderator", ""))
	fixture.expectReportItems("a moderator deleting it", both(1), moderators)

	root := fixture.send(fixture.bea, "a root", "")
	openCase("a reply in a deleted thread", root)
	if _, err := fixture.svc.DeleteThread(fixture.owner, connect.NewRequest(&chatv1.DeleteThreadRequest{MessageId: root})); err != nil {
		t.Fatalf("delete thread: %v", err)
	}
	fixture.expectReportItems("its thread being deleted", both(1), moderators)

	// The case that stayed open is still the one they hold.
	if items, unread := reportItems(t, fixture.svc, fixture.owner); len(items) != 1 || items[0].Preview != "kept" || unread != 1 {
		t.Errorf("what is left: %+v, unread count %d", items, unread)
	}
	// A report after a close is a new case and a new item.
	again := fixture.send(fixture.bea, "dismissed once", "")
	fixture.mustReport(fixture.ada, again)
	if err := fixture.resolve(fixture.owner, reportOf("dismissed once"), dismiss); err != nil {
		t.Fatal(err)
	}
	sub := fixture.own(fixture.owner)
	fixture.mustReport(fixture.cal, again)
	fixture.expectReportItems("a report after a dismissal", both(2), moderators)
	if heard := reportsHeard(sub); len(heard) != 1 {
		t.Errorf("a new case after a dismissal sent %d activity_item_created, want 1", len(heard))
	}
}

// A case that goes with its channel takes its items by the foreign key;
// one whose message the retention sweep hard-deleted stays open, and so
// does its item, without the text once the sweep has blanked the copy.
func TestReportActivityFollowsItsCase(t *testing.T) {
	fixture := newReportsFixture(t)
	moderators := map[string]context.Context{"the owner": fixture.owner, "an admin": fixture.dee}
	created, err := fixture.svc.CreateChannel(fixture.owner, connect.NewRequest(&chatv1.CreateChannelRequest{
		SpaceId: fixture.spaceID, Name: "doomed", Kind: chatv1.ChannelKind_CHANNEL_KIND_TEXT,
	}))
	if err != nil {
		t.Fatal(err)
	}
	doomed, err := fixture.svc.SendMessage(fixture.bea, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: created.Msg.Channel.Id, Content: "in a doomed channel"}))
	if err != nil {
		t.Fatal(err)
	}
	fixture.mustReport(fixture.ada, doomed.Msg.Message.Id)
	swept := fixture.send(fixture.bea, "old news", "")
	fixture.mustReport(fixture.ada, swept)
	fixture.expectReportItems("two reports", map[string]int{"the owner": 2, "an admin": 2}, moderators)

	if _, err := fixture.svc.DeleteChannel(fixture.owner, connect.NewRequest(&chatv1.DeleteChannelRequest{ChannelId: created.Msg.Channel.Id})); err != nil {
		t.Fatalf("delete channel: %v", err)
	}
	fixture.expectReportItems("the channel being deleted", map[string]int{"the owner": 1, "an admin": 1}, moderators)

	ctx := context.Background()
	if _, err := fixture.pool.Exec(ctx, `DELETE FROM messages WHERE id = $1`, swept); err != nil {
		t.Fatal(err)
	}
	if items, _ := reportItems(t, fixture.svc, fixture.owner); len(items) != 1 || items[0].Preview != "old news" {
		t.Fatalf("after the message was hard-deleted: %+v", items)
	}
	if _, err := fixture.pool.Exec(ctx, `UPDATE message_reports SET snapshot_text = '' WHERE message_id IS NULL`); err != nil {
		t.Fatal(err)
	}
	if items, unread := reportItems(t, fixture.svc, fixture.owner); len(items) != 1 || items[0].Preview != "" || unread != 1 {
		t.Errorf("after the copy was blanked: %+v, unread count %d", items, unread)
	}
	var orphans int
	if err := fixture.pool.QueryRow(ctx,
		`SELECT count(*) FROM activity_items a WHERE a.kind = 'report'
		   AND NOT EXISTS (SELECT 1 FROM message_reports r WHERE r.id = a.report_id AND r.status = 1)`).Scan(&orphans); err != nil || orphans != 0 {
		t.Errorf("%d report items without an open case (%v)", orphans, err)
	}
}

// Someone who stops moderating the space keeps no report items: a role
// taken away, or leaving. Coming back as a member brings none back.
func TestReportActivityGoesWithTheRole(t *testing.T) {
	fixture := newReportsFixture(t)
	if _, err := fixture.svc.SetMemberRole(fixture.owner, connect.NewRequest(&chatv1.SetMemberRoleRequest{
		SpaceId: fixture.spaceID, UserId: authctx.UserID(fixture.cal), Role: chatv1.SpaceRole_SPACE_ROLE_ADMIN,
	})); err != nil {
		t.Fatal(err)
	}
	people := map[string]context.Context{"the owner": fixture.owner, "dee": fixture.dee, "cal": fixture.cal}
	fixture.mustReport(fixture.ada, fixture.send(fixture.bea, "buy my coins", ""))
	fixture.expectReportItems("a report", map[string]int{"the owner": 1, "dee": 1, "cal": 1}, people)

	if _, err := fixture.svc.SetMemberRole(fixture.owner, connect.NewRequest(&chatv1.SetMemberRoleRequest{
		SpaceId: fixture.spaceID, UserId: authctx.UserID(fixture.dee), Role: chatv1.SpaceRole_SPACE_ROLE_MEMBER,
	})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReportItems("an admin made a member", map[string]int{"the owner": 1, "dee": 0, "cal": 1}, people)
	if _, unread := reportItems(t, fixture.svc, fixture.dee); unread != 0 {
		t.Errorf("the former admin's unread count = %d", unread)
	}

	if _, err := fixture.svc.LeaveSpace(fixture.cal, connect.NewRequest(&chatv1.LeaveSpaceRequest{SpaceId: fixture.spaceID})); err != nil {
		t.Fatalf("leave: %v", err)
	}
	joinSpace(t, fixture.svc, fixture.owner, fixture.spaceID, fixture.cal)
	fixture.expectReportItems("an admin leaving and rejoining", map[string]int{"the owner": 1, "dee": 0, "cal": 0}, people)
}

// The item a later filing creates is previewed from the case's copy, in
// the live event as in the feed: an edit made since the first report is
// for the people in the channel, and a moderator outside a private
// channel is sent only what was reported.
func TestReportActivityEventPreviewsTheCopy(t *testing.T) {
	fixture := newPrivateFixture(t)
	fixture.add(t, fixture.cal)
	dee := newUser(t, fixture.pool, "dee", authctx.RoleMember)
	eve := newUser(t, fixture.pool, "eve", authctx.RoleMember)
	joinSpace(t, fixture.svc, fixture.owner, fixture.spaceID, dee, eve)
	fixture.add(t, eve)
	messageID := fixture.send(t, fixture.bea, "original text", "")
	report := func(person context.Context) {
		t.Helper()
		if _, err := fixture.svc.ReportMessage(person, connect.NewRequest(&chatv1.ReportMessageRequest{
			MessageId: messageID, Reason: chatv1.ReportReason_REPORT_REASON_SPAM,
		})); err != nil {
			t.Fatalf("report: %v", err)
		}
	}
	report(fixture.cal)

	// Dee becomes an admin after the first filing, outside the channel,
	// so the next filing creates their item. The author edits in between.
	if _, err := fixture.svc.SetMemberRole(fixture.owner, connect.NewRequest(&chatv1.SetMemberRoleRequest{
		SpaceId: fixture.spaceID, UserId: authctx.UserID(dee), Role: chatv1.SpaceRole_SPACE_ROLE_ADMIN,
	})); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.EditMessage(fixture.bea, connect.NewRequest(&chatv1.EditMessageRequest{MessageId: messageID, Content: "edited since"})); err != nil {
		t.Fatal(err)
	}
	sub := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(dee)))
	defer sub.Close()
	report(eve)

	heard := reportsHeard(sub)
	if len(heard) != 1 || heard[0].Preview != "original text" || heard[0].ChannelId != "" || heard[0].MessageId != "" {
		t.Fatalf("the new moderator heard %+v, want one item previewing the copy", heard)
	}
	if listed, _ := reportItems(t, fixture.svc, dee); len(listed) != 1 || listed[0].Preview != "original text" || listed[0].Id != heard[0].Id {
		t.Errorf("their feed shows %+v", listed)
	}
}

// A report item is shown only while its holder moderates its space,
// whatever left the row behind: the feed, its count and what push asks
// all leave it out, and a credential that withholds messages.moderate
// reads none.
func TestReportActivityNeedsAModeratorToRead(t *testing.T) {
	fixture := newReportsFixture(t)
	ctx := context.Background()
	joined := newUser(t, fixture.pool, "root", authctx.RoleAdmin)
	if _, err := fixture.svc.JoinSpace(joined, connect.NewRequest(&chatv1.JoinSpaceRequest{SpaceId: fixture.spaceID})); err != nil {
		t.Fatalf("join: %v", err)
	}
	fixture.mustReport(fixture.ada, fixture.send(fixture.bea, "buy my coins", ""))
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
		items, unread := reportItems(t, fixture.svc, person)
		if len(items) != want || int(unread) != want {
			t.Errorf("%s is shown %d report items, unread count %d, want %d", who, len(items), unread, want)
		}
	}

	// A server admin who joined holds one, until they stop being one.
	theirs, _ := reportItems(t, fixture.svc, joined)
	if len(theirs) != 1 || !pending(joined, theirs[0].Id) {
		t.Fatalf("the server admin's item: %+v", theirs)
	}
	if _, err := fixture.pool.Exec(ctx, `UPDATE users SET role = 'member' WHERE id = $1`, authctx.UserID(joined)); err != nil {
		t.Fatal(err)
	}
	demoted := authctx.WithIdentity(ctx, authctx.Identity{UserID: authctx.UserID(joined), Role: authctx.RoleMember})
	shown("a former server admin", demoted, 0)
	if pending(joined, theirs[0].Id) {
		t.Error("a former server admin's item is still pending for push")
	}

	// A role changed by a path that deleted nothing (a bot's admin role
	// cleared, a demotion racing the report): the row is there, unseen.
	admins, _ := reportItems(t, fixture.svc, fixture.dee)
	if len(admins) != 1 {
		t.Fatalf("the admin's item: %+v", admins)
	}
	if _, err := fixture.pool.Exec(ctx, `UPDATE space_members SET role = 'member' WHERE space_id = $1 AND user_id = $2`,
		fixture.spaceID, authctx.UserID(fixture.dee)); err != nil {
		t.Fatal(err)
	}
	shown("an admin made a member behind the service's back", fixture.dee, 0)
	if pending(fixture.dee, admins[0].Id) {
		t.Error("their item is still pending for push")
	}
	read, err := fixture.svc.MarkActivityRead(fixture.dee, connect.NewRequest(&chatv1.MarkActivityReadRequest{}))
	if err != nil || read.Msg.UnreadCount != 0 {
		t.Errorf("their unread count from MarkActivityRead = %d (%v)", read.Msg.GetUnreadCount(), err)
	}

	// The owner's own tokens: one that reads but does not moderate sees
	// no report item; one that moderates does.
	token := func(grants ...authctx.Action) context.Context {
		return authctx.WithIdentity(ctx, authctx.Identity{
			UserID: authctx.UserID(fixture.owner), Role: authctx.RoleMember,
			Credential: authctx.Credential{ID: "token", Kind: authctx.CredentialPersonalToken, Grants: grants},
		})
	}
	reads := []authctx.Action{authctx.ActivityRead, authctx.MessagesRead, authctx.DMsRead}
	shown("a read-only token of the owner's", token(reads...), 0)
	shown("a token with messages.moderate", token(append(reads, authctx.MessagesModerate)...), 1)
	shown("the owner signed in", fixture.owner, 1)
}
