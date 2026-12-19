package chat_test

import (
	"context"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// A deactivated account collects no Activity and no mention rows while
// it is off: not by @channel, a group, its own name, a reply, a thread
// or a conversation. Its name stays in the message. Reactivated, it
// hears of new messages again; nothing is backfilled.
func TestDeactivatedAccountCollectsNoActivity(t *testing.T) {
	fixture := newPrivateFixture(t)
	ctx := context.Background()
	beaID, calID := authctx.UserID(fixture.bea), authctx.UserID(fixture.cal)
	setActive := func(id string, active bool) {
		t.Helper()
		query := "UPDATE users SET deactivated_at = now() WHERE id = $1"
		if active {
			query = "UPDATE users SET deactivated_at = NULL WHERE id = $1"
		}
		if _, err := fixture.pool.Exec(ctx, query, id); err != nil {
			t.Fatal(err)
		}
	}
	count := func(table, userID string) int {
		t.Helper()
		var rows int
		if err := fixture.pool.QueryRow(ctx, "SELECT count(*) FROM "+table+" WHERE user_id = $1", userID).Scan(&rows); err != nil {
			t.Fatal(err)
		}
		return rows
	}
	send := func(person context.Context, channelID, content, threadRoot, replyTo string) *chatv1.Message {
		t.Helper()
		res, err := fixture.svc.SendMessage(person, connect.NewRequest(&chatv1.SendMessageRequest{
			ChannelId: channelID, Content: content, ThreadRootId: threadRoot, ReplyToMessageId: replyTo,
		}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Message
	}
	group, err := fixture.svc.CreateGroup(fixture.owner, connect.NewRequest(&chatv1.CreateGroupRequest{
		SpaceId: fixture.spaceID, Handle: "crew", Name: "Crew", UserIds: []string{beaID, calID},
	}))
	if err != nil {
		t.Fatal(err)
	}
	trio, err := fixture.svc.OpenDirectMessage(fixture.owner, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{beaID, calID}}))
	if err != nil {
		t.Fatal(err)
	}
	trioID := trio.Msg.DirectMessage.Channel.Id
	fromBea := send(fixture.bea, fixture.generalID, "bea's thoughts", "", "")
	send(fixture.bea, fixture.generalID, "bea in the thread", fromBea.Id, "")
	beforeItems, beforeMentions := count("activity_items", beaID), count("message_mentions", beaID)

	setActive(beaID, false)
	direct := send(fixture.owner, fixture.generalID, "hi "+mentionOf(fixture.bea), "", "")
	everyone := send(fixture.owner, fixture.generalID, "hello @channel", "", "")
	crew := send(fixture.owner, fixture.generalID, "hey "+groupMention(group.Msg.Group.Id), "", "")
	send(fixture.owner, fixture.generalID, "a reply", "", fromBea.Id)
	send(fixture.owner, fixture.generalID, "in the thread too", fromBea.Id, "")
	send(fixture.owner, trioID, "hello both", "", "")

	if got := count("activity_items", beaID); got != beforeItems {
		t.Errorf("bea has %d items while deactivated, want %d", got, beforeItems)
	}
	if got := count("message_mentions", beaID); got != beforeMentions {
		t.Errorf("bea has %d mention rows while deactivated, want %d", got, beforeMentions)
	}
	if !strings.Contains(direct.Content, "<@u:"+beaID+":") {
		t.Errorf("the token of bea left the message: %q", direct.Content)
	}
	for _, msg := range []*chatv1.Message{direct, everyone, crew} {
		if slices.Contains(msg.MentionUserIds, beaID) {
			t.Errorf("%q mentions bea: %v", msg.Content, msg.MentionUserIds)
		}
	}
	if !slices.Contains(everyone.MentionUserIds, calID) || !slices.Contains(crew.MentionUserIds, calID) {
		t.Errorf("cal was not reached: @channel %v, group %v", everyone.MentionUserIds, crew.MentionUserIds)
	}
	if count("activity_items", calID) < 3 {
		t.Errorf("cal has %d items, want the @channel, the group and the conversation", count("activity_items", calID))
	}

	setActive(beaID, true)
	again := send(fixture.owner, fixture.generalID, "back "+mentionOf(fixture.bea), "", "")
	if !slices.Contains(again.MentionUserIds, beaID) || count("activity_items", beaID) != beforeItems+1 {
		t.Errorf("reactivated bea: mentions %v, %d items, want one new item", again.MentionUserIds, count("activity_items", beaID))
	}
}

// A deleted account in a group conversation collects nothing either.
func TestDeletedParticipantCollectsNoActivity(t *testing.T) {
	fixture := newPrivateFixture(t)
	ctx := context.Background()
	beaID, calID := authctx.UserID(fixture.bea), authctx.UserID(fixture.cal)
	trio, err := fixture.svc.OpenDirectMessage(fixture.owner, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{beaID, calID}}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.pool.Exec(ctx, "UPDATE users SET deactivated_at = now(), deleted_at = now() WHERE id = $1", beaID); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.SendMessage(fixture.owner, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: trio.Msg.DirectMessage.Channel.Id, Content: "still here",
	})); err != nil {
		t.Fatal(err)
	}
	var bea, cal int
	if err := fixture.pool.QueryRow(ctx,
		"SELECT count(*) FILTER (WHERE user_id = $1), count(*) FILTER (WHERE user_id = $2) FROM activity_items", beaID, calID).Scan(&bea, &cal); err != nil {
		t.Fatal(err)
	}
	if bea != 0 || cal != 1 {
		t.Errorf("items: deleted bea %d, cal %d; want 0 and 1", bea, cal)
	}
}

// A deactivated space admin moderates nothing: no report items.
func TestDeactivatedAdminIsNoReportModerator(t *testing.T) {
	fixture := newPrivateFixture(t)
	ctx := context.Background()
	beaID := authctx.UserID(fixture.bea)
	if _, err := fixture.svc.SetMemberRole(fixture.owner, connect.NewRequest(&chatv1.SetMemberRoleRequest{
		SpaceId: fixture.spaceID, UserId: beaID, Role: chatv1.SpaceRole_SPACE_ROLE_ADMIN,
	})); err != nil {
		t.Fatal(err)
	}
	moderators, err := fixture.svc.ReportModerators(ctx, fixture.spaceID)
	if err != nil || !slices.Contains(moderators, beaID) {
		t.Fatalf("moderators %v (%v), want bea among them", moderators, err)
	}
	if _, err := fixture.pool.Exec(ctx, "UPDATE users SET deactivated_at = now() WHERE id = $1", beaID); err != nil {
		t.Fatal(err)
	}
	moderators, err = fixture.svc.ReportModerators(ctx, fixture.spaceID)
	if err != nil || slices.Contains(moderators, beaID) || !slices.Contains(moderators, authctx.UserID(fixture.owner)) {
		t.Errorf("moderators %v (%v), want the owner and not bea", moderators, err)
	}
}

// A deactivated person can't be put in a private channel.
func TestDeactivatedAccountJoinsNoChannel(t *testing.T) {
	fixture := newPrivateFixture(t)
	calID := authctx.UserID(fixture.cal)
	if _, err := fixture.pool.Exec(context.Background(), "UPDATE users SET deactivated_at = now() WHERE id = $1", calID); err != nil {
		t.Fatal(err)
	}
	_, err := fixture.svc.AddChannelMembers(fixture.owner, connect.NewRequest(&chatv1.AddChannelMembersRequest{
		ChannelId: fixture.secretID, UserIds: []string{calID},
	}))
	if code(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), "deactivated account can't be added to a channel") {
		t.Errorf("adding deactivated cal: %v", err)
	}
}
