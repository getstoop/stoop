package chat_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// reportListeners is one subscription per person the reports_changed
// tests ask about, and the space's own topic.
type reportListeners struct {
	owner, dee, ada, bea, serverAdmin, space *events.Subscription
}

func (f *reportsFixture) listen(serverAdmin context.Context) reportListeners {
	f.t.Helper()
	own := func(person context.Context) *events.Subscription {
		sub := f.bus.Subscribe(events.UserTopic(authctx.UserID(person)))
		f.t.Cleanup(sub.Close)
		return sub
	}
	space := f.bus.Subscribe(events.SpaceTopic(f.spaceID))
	f.t.Cleanup(space.Close)
	return reportListeners{
		owner: own(f.owner), dee: own(f.dee), ada: own(f.ada), bea: own(f.bea),
		serverAdmin: own(serverAdmin), space: space,
	}
}

// reportsChanged empties a subscription and counts its reports_changed
// events for the space. The bus delivers before Publish returns, so what
// an RPC published is waiting by the time it answers.
func reportsChanged(t *testing.T, sub *events.Subscription, spaceID string) int {
	t.Helper()
	heard := 0
	for {
		select {
		case ev := <-sub.Events():
			changed := ev.GetReportsChanged()
			if changed == nil {
				continue
			}
			if changed.SpaceId != spaceID || ev.EventId == "" {
				t.Errorf("reports_changed = %v", ev)
			}
			heard++
		default:
			return heard
		}
	}
}

// expect checks that each moderator heard reports_changed this many times
// since the last check, and that nobody else heard it at all.
func (l reportListeners) expect(t *testing.T, spaceID string, want int, after string) {
	t.Helper()
	for name, sub := range map[string]*events.Subscription{"the owner": l.owner, "an admin": l.dee} {
		if got := reportsChanged(t, sub, spaceID); got != want {
			t.Errorf("after %s, %s heard reports_changed %d times, want %d", after, name, got, want)
		}
	}
	for name, sub := range map[string]*events.Subscription{
		"the reporter": l.ada, "the author": l.bea, "a server admin who has not joined": l.serverAdmin, "the space": l.space,
	} {
		if got := reportsChanged(t, sub, spaceID); got != 0 {
			t.Errorf("after %s, %s heard reports_changed %d times, want none", after, name, got)
		}
	}
}

// The space's admins and owner hear reports_changed when a case opens,
// gains a filing or closes, and at no other time; members, the space's
// own topic and a server admin who has not joined never hear it.
func TestReportsChangedReachesModeratorsOnly(t *testing.T) {
	fixture := newReportsFixture(t)
	serverAdmin := newUser(t, fixture.pool, "root", authctx.RoleAdmin)
	messageID := fixture.send(fixture.bea, "buy my coins", "")
	listeners := fixture.listen(serverAdmin)

	fixture.mustReport(fixture.ada, messageID)
	listeners.expect(t, fixture.spaceID, 1, "a case opening")

	fixture.mustReport(fixture.ada, messageID)
	listeners.expect(t, fixture.spaceID, 0, "the same person reporting again")

	fixture.mustReport(fixture.cal, messageID)
	listeners.expect(t, fixture.spaceID, 1, "a second person's report")

	// A refused report changes nothing.
	if err := fixture.report(fixture.bea, messageID, chatv1.ReportReason_REPORT_REASON_SPAM, ""); err == nil {
		t.Fatal("the author reported their own message")
	}
	listeners.expect(t, fixture.spaceID, 0, "a refused report")

	reportID := fixture.list(fixture.owner, false)[0].Id
	if err := fixture.resolve(fixture.dee, reportID, dismiss); err != nil {
		t.Fatal(err)
	}
	listeners.expect(t, fixture.spaceID, 1, "a dismissal")

	// Closing a closed case, either way, changes nothing.
	for _, outcome := range []chatv1.MessageReportOutcome{dismiss, remove} {
		if err := fixture.resolve(fixture.owner, reportID, outcome); err != nil {
			t.Fatal(err)
		}
	}
	listeners.expect(t, fixture.spaceID, 0, "closing a closed case")

	fixture.mustReport(fixture.ada, messageID)
	listeners.expect(t, fixture.spaceID, 1, "a report after a dismissal")
	if err := fixture.resolve(fixture.owner, fixture.list(fixture.owner, false)[0].Id, remove); err != nil {
		t.Fatal(err)
	}
	listeners.expect(t, fixture.spaceID, 1, "a removal")
}

// Deleting a reported message in its channel closes the case, so the
// moderators hear of it: by the author, by a moderator, and by Delete
// thread. A delete that closes no case says nothing.
func TestReportsChangedOnDeleteInTheChannel(t *testing.T) {
	fixture := newReportsFixture(t)
	serverAdmin := newUser(t, fixture.pool, "root", authctx.RoleAdmin)
	deleteMessage := func(person context.Context, messageID string) {
		t.Helper()
		if _, err := fixture.svc.DeleteMessage(person, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: messageID})); err != nil {
			t.Fatalf("delete: %v", err)
		}
	}
	deleteThread := func(rootID string) {
		t.Helper()
		if _, err := fixture.svc.DeleteThread(fixture.owner, connect.NewRequest(&chatv1.DeleteThreadRequest{MessageId: rootID})); err != nil {
			t.Fatalf("delete thread: %v", err)
		}
	}
	byAuthor := fixture.send(fixture.bea, "one", "")
	byModerator := fixture.send(fixture.bea, "two", "")
	unreported := fixture.send(fixture.bea, "three", "")
	reportedRoot := fixture.send(fixture.bea, "a root", "")
	reportedReply := fixture.send(fixture.bea, "a reply", reportedRoot)
	quietRoot := fixture.send(fixture.bea, "another root", "")
	fixture.send(fixture.cal, "another reply", quietRoot)
	for _, id := range []string{byAuthor, byModerator, reportedRoot, reportedReply} {
		fixture.mustReport(fixture.ada, id)
	}
	listeners := fixture.listen(serverAdmin)

	deleteMessage(fixture.bea, byAuthor)
	listeners.expect(t, fixture.spaceID, 1, "the author deleting a reported message")

	deleteMessage(fixture.dee, byModerator)
	listeners.expect(t, fixture.spaceID, 1, "a moderator deleting a reported message")

	deleteMessage(fixture.bea, unreported)
	listeners.expect(t, fixture.spaceID, 0, "deleting a message nobody reported")

	// Two cases close in one transaction: one event.
	deleteThread(reportedRoot)
	listeners.expect(t, fixture.spaceID, 1, "deleting a thread with reported messages")

	deleteThread(quietRoot)
	listeners.expect(t, fixture.spaceID, 0, "deleting a thread nobody reported")

	if open := fixture.list(fixture.owner, false); len(open) != 0 {
		t.Errorf("open cases = %d, want 0", len(open))
	}
}

// open_report_count is the open cases as the caller would list them: a
// moderator's leaves out their own messages, and it is zero for anyone
// who does not hold messages.moderate.
func TestSpaceOpenReportCount(t *testing.T) {
	fixture := newReportsFixture(t)
	serverAdmin := newUser(t, fixture.pool, "root", authctx.RoleAdmin)
	listed := func(person context.Context, all bool) int32 {
		t.Helper()
		res, err := fixture.svc.ListSpaces(person, connect.NewRequest(&chatv1.ListSpacesRequest{All: all}))
		if err != nil {
			t.Fatalf("list spaces: %v", err)
		}
		for _, space := range res.Msg.Spaces {
			if space.Id == fixture.spaceID {
				return space.OpenReportCount
			}
		}
		t.Fatal("the space is not listed")
		return 0
	}
	fetched := func(person context.Context) int32 {
		t.Helper()
		res, err := fixture.svc.GetSpace(person, connect.NewRequest(&chatv1.GetSpaceRequest{SpaceId: fixture.spaceID}))
		if err != nil {
			t.Fatalf("get space: %v", err)
		}
		return res.Msg.Space.OpenReportCount
	}
	check := func(when string, wantOwner, wantDee int32) {
		t.Helper()
		for _, person := range []struct {
			name string
			ctx  context.Context
			want int32
		}{
			{"the owner", fixture.owner, wantOwner},
			{"an admin, without their own message", fixture.dee, wantDee},
			{"a member who reported", fixture.ada, 0},
			{"a member who was reported", fixture.bea, 0},
		} {
			if got := listed(person.ctx, false); got != person.want {
				t.Errorf("%s: ListSpaces counts %d for %s, want %d", when, got, person.name, person.want)
			}
			if got := fetched(person.ctx); got != person.want {
				t.Errorf("%s: GetSpace counts %d for %s, want %d", when, got, person.name, person.want)
			}
		}
		// A server admin moderates the space without joining it.
		if got := listed(serverAdmin, true); got != wantOwner {
			t.Errorf("%s: ListSpaces(all) counts %d for a server admin, want %d", when, got, wantOwner)
		}
	}

	check("with no reports", 0, 0)

	byMember := fixture.send(fixture.bea, "buy my coins", "")
	byAdmin := fixture.send(fixture.dee, "an admin's joke", "")
	fixture.mustReport(fixture.ada, byMember)
	fixture.mustReport(fixture.cal, byMember)
	fixture.mustReport(fixture.ada, byAdmin)
	check("with two open cases", 2, 1)

	if err := fixture.resolve(fixture.owner, fixture.list(fixture.dee, false)[0].Id, dismiss); err != nil {
		t.Fatal(err)
	}
	check("with one dismissed", 1, 0)

	// A space with no reports is not counted with another's.
	other, err := fixture.svc.CreateSpace(fixture.owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Yard"}))
	if err != nil {
		t.Fatal(err)
	}
	res, err := fixture.svc.ListSpaces(fixture.owner, connect.NewRequest(&chatv1.ListSpacesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	for _, space := range res.Msg.Spaces {
		if space.Id == other.Msg.Space.Id && space.OpenReportCount != 0 {
			t.Errorf("a space with no reports counts %d", space.OpenReportCount)
		}
	}
}

// A moderator hears nothing about a case of their own message, as they
// see nothing of it: not when it is reported, closed, or closed by their
// own delete. The other moderators hear each.
func TestReportsChangedLeavesOutTheAuthor(t *testing.T) {
	fixture := newReportsFixture(t)
	own := func(person context.Context) *events.Subscription {
		sub := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(person)))
		t.Cleanup(sub.Close)
		return sub
	}
	owner, dee := own(fixture.owner), own(fixture.dee)
	expect := func(after string, wantOwner, wantDee int) {
		t.Helper()
		if got := reportsChanged(t, owner, fixture.spaceID); got != wantOwner {
			t.Errorf("after %s, the owner heard reports_changed %d times, want %d", after, got, wantOwner)
		}
		if got := reportsChanged(t, dee, fixture.spaceID); got != wantDee {
			t.Errorf("after %s, the admin heard reports_changed %d times, want %d", after, got, wantDee)
		}
	}
	deleteThread := func(rootID string) {
		t.Helper()
		if _, err := fixture.svc.DeleteThread(fixture.owner, connect.NewRequest(&chatv1.DeleteThreadRequest{MessageId: rootID})); err != nil {
			t.Fatalf("delete thread: %v", err)
		}
	}

	dismissed := fixture.send(fixture.dee, "an admin's joke", "")
	fixture.mustReport(fixture.ada, dismissed)
	expect("the admin's message being reported", 1, 0)
	fixture.mustReport(fixture.cal, dismissed)
	expect("a second report of it", 1, 0)
	if err := fixture.resolve(fixture.owner, fixture.list(fixture.owner, false)[0].Id, dismiss); err != nil {
		t.Fatal(err)
	}
	expect("its dismissal", 1, 0)

	removed := fixture.send(fixture.dee, "another", "")
	fixture.mustReport(fixture.ada, removed)
	if err := fixture.resolve(fixture.owner, fixture.list(fixture.owner, false)[0].Id, remove); err != nil {
		t.Fatal(err)
	}
	expect("its report and removal", 2, 0)

	retracted := fixture.send(fixture.dee, "never mind", "")
	fixture.mustReport(fixture.ada, retracted)
	if _, err := fixture.svc.DeleteMessage(fixture.dee, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: retracted})); err != nil {
		t.Fatal(err)
	}
	expect("the admin deleting their own reported message", 2, 0)

	// A thread whose reported messages are all the admin's.
	theirs := fixture.send(fixture.dee, "a root", "")
	theirReply := fixture.send(fixture.dee, "a reply", theirs)
	fixture.mustReport(fixture.ada, theirs)
	fixture.mustReport(fixture.ada, theirReply)
	deleteThread(theirs)
	expect("a thread of only the admin's reported messages going", 3, 0)

	// One with someone else's too: that case is theirs to hear about.
	mixed := fixture.send(fixture.dee, "another root", "")
	othersReply := fixture.send(fixture.bea, "a reply", mixed)
	fixture.mustReport(fixture.ada, mixed)
	expect("the admin's root being reported", 1, 0)
	fixture.mustReport(fixture.ada, othersReply)
	expect("a member's reply being reported", 1, 1)
	deleteThread(mixed)
	expect("a thread with both going", 1, 1)
}

// A server admin who joined the space as a member moderates it, so they
// hear reports_changed like its admins.
func TestReportsChangedReachesAServerAdminWhoJoined(t *testing.T) {
	fixture := newReportsFixture(t)
	serverAdmin := newUser(t, fixture.pool, "root", authctx.RoleAdmin)
	if _, err := fixture.svc.JoinSpace(serverAdmin, connect.NewRequest(&chatv1.JoinSpaceRequest{SpaceId: fixture.spaceID})); err != nil {
		t.Fatalf("join: %v", err)
	}
	member, err := fixture.svc.GetMember(serverAdmin, connect.NewRequest(&chatv1.GetMemberRequest{
		SpaceId: fixture.spaceID, UserId: authctx.UserID(serverAdmin),
	}))
	if err != nil || member.Msg.Member.Role != chatv1.SpaceRole_SPACE_ROLE_MEMBER {
		t.Fatalf("the server admin joined as %v (%v), want a member", member.Msg.GetMember().GetRole(), err)
	}
	sub := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(serverAdmin)))
	defer sub.Close()

	fixture.mustReport(fixture.ada, fixture.send(fixture.bea, "buy my coins", ""))
	if got := reportsChanged(t, sub, fixture.spaceID); got != 1 {
		t.Errorf("a server admin in the space heard reports_changed %d times, want 1", got)
	}
	moderators, err := fixture.svc.ReportModerators(context.Background(), fixture.spaceID, authctx.UserID(fixture.dee))
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]bool{authctx.UserID(fixture.owner): true, authctx.UserID(serverAdmin): true}
	if len(moderators) != len(want) {
		t.Fatalf("moderators without the admin = %v, want the owner and the server admin", moderators)
	}
	for _, id := range moderators {
		if !want[id] {
			t.Errorf("moderators include %s", id)
		}
	}
}

// Deleting a channel takes its cases with it, so the moderators are told
// to count again when open ones went.
func TestReportsChangedOnChannelDelete(t *testing.T) {
	fixture := newReportsFixture(t)
	serverAdmin := newUser(t, fixture.pool, "root", authctx.RoleAdmin)
	channel := func(name string) string {
		t.Helper()
		res, err := fixture.svc.CreateChannel(fixture.owner, connect.NewRequest(&chatv1.CreateChannelRequest{
			SpaceId: fixture.spaceID, Name: name, Kind: chatv1.ChannelKind_CHANNEL_KIND_TEXT,
		}))
		if err != nil {
			t.Fatalf("create channel: %v", err)
		}
		return res.Msg.Channel.Id
	}
	remove := func(channelID string) {
		t.Helper()
		if _, err := fixture.svc.DeleteChannel(fixture.owner, connect.NewRequest(&chatv1.DeleteChannelRequest{ChannelId: channelID})); err != nil {
			t.Fatalf("delete channel: %v", err)
		}
	}
	reported, closedOnly, quiet := channel("reported"), channel("closed-only"), channel("quiet")
	post := func(channelID, content string) string {
		t.Helper()
		res, err := fixture.svc.SendMessage(fixture.bea, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: content}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Message.Id
	}
	fixture.mustReport(fixture.ada, post(closedOnly, "a bad joke"))
	if err := fixture.resolve(fixture.owner, fixture.list(fixture.owner, false)[0].Id, dismiss); err != nil {
		t.Fatal(err)
	}
	fixture.mustReport(fixture.ada, post(reported, "buy my coins"))
	post(quiet, "hello")
	listeners := fixture.listen(serverAdmin)

	remove(quiet)
	listeners.expect(t, fixture.spaceID, 0, "deleting a channel with no reports")
	remove(closedOnly)
	listeners.expect(t, fixture.spaceID, 0, "deleting a channel with only closed cases")
	remove(reported)
	listeners.expect(t, fixture.spaceID, 1, "deleting a channel with an open case")

	res, err := fixture.svc.GetSpace(fixture.owner, connect.NewRequest(&chatv1.GetSpaceRequest{SpaceId: fixture.spaceID}))
	if err != nil || res.Msg.Space.OpenReportCount != 0 {
		t.Errorf("open reports after the delete = %d (%v), want 0", res.Msg.GetSpace().GetOpenReportCount(), err)
	}
}

// A credential that withholds messages.moderate gets no count, as it
// gets no list.
func TestSpaceOpenReportCountNeedsTheCredential(t *testing.T) {
	fixture := newReportsFixture(t)
	fixture.mustReport(fixture.ada, fixture.send(fixture.bea, "buy my coins", ""))
	token := func(grants ...authctx.Action) context.Context {
		return authctx.WithIdentity(context.Background(), authctx.Identity{
			UserID: authctx.UserID(fixture.owner), Role: authctx.RoleMember,
			Credential: authctx.Credential{ID: "token", Kind: authctx.CredentialPersonalToken, Grants: grants},
		})
	}
	count := func(person context.Context) int32 {
		t.Helper()
		res, err := fixture.svc.GetSpace(person, connect.NewRequest(&chatv1.GetSpaceRequest{SpaceId: fixture.spaceID}))
		if err != nil {
			t.Fatalf("get space: %v", err)
		}
		return res.Msg.Space.OpenReportCount
	}
	if got := count(token(authctx.SpaceRead, authctx.MessagesRead)); got != 0 {
		t.Errorf("a read-only token of the owner's counts %d, want 0", got)
	}
	if got := count(token(authctx.SpaceRead, authctx.MessagesModerate)); got != 1 {
		t.Errorf("a token with messages.moderate counts %d, want 1", got)
	}
}
