package chat_test

import (
	"context"
	"slices"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// A bot holds what an admin holds and still moderates nothing: a report
// names it nowhere, sends it no event and writes it no activity item.
func TestABotIsNeverAModerator(t *testing.T) {
	fixture := newReportsFixture(t)
	bot := newBot(t, fixture.pool, "warden")
	if err := fixture.svc.AddBotMember(context.Background(), fixture.spaceID, bot); err != nil {
		t.Fatal(err)
	}
	sub := fixture.bus.Subscribe(events.UserTopic(bot))
	defer sub.Close()

	fixture.mustReport(fixture.ada, fixture.send(fixture.bea, "buy my coins", ""))
	if got := reportsChanged(t, sub, fixture.spaceID); got != 0 {
		t.Errorf("a bot heard reports_changed %d times, want none", got)
	}
	moderators, err := fixture.svc.ReportModerators(context.Background(), fixture.spaceID)
	if err != nil {
		t.Fatal(err)
	}
	if slices.Contains(moderators, bot) || len(moderators) != 2 {
		t.Errorf("moderators = %v, want the owner and the admin", moderators)
	}
	var items int
	if err := fixture.pool.QueryRow(context.Background(), `SELECT count(*) FROM activity_items WHERE user_id = $1`, bot).Scan(&items); err != nil || items != 0 {
		t.Errorf("the bot holds %d activity items (%v), want none", items, err)
	}
}

// A bot never comes to own a space: not by transfer, and not as the heir
// when the owner's account goes.
func TestABotNeverOwnsASpace(t *testing.T) {
	pool, _, svc := newTestService(t)
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	fallback := authctx.UserID(newUser(t, pool, "root", authctx.RoleAdmin))
	space, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID := space.Msg.Space.Id
	bot := newBot(t, pool, "uptime")
	if err := svc.AddBotMember(context.Background(), spaceID, bot); err != nil {
		t.Fatal(err)
	}

	if _, err := svc.TransferOwnership(owner, connect.NewRequest(&chatv1.TransferOwnershipRequest{SpaceId: spaceID, UserId: bot})); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("transfer to a bot: %v, want failed precondition", err)
	}
	if role := memberRole(t, pool, spaceID, owner); role != "owner" {
		t.Errorf("the owner after a refused transfer = %s", role)
	}

	// The bot is the only other member: the space goes to the fallback.
	if _, err := svc.RemovePerson(context.Background(), authctx.UserID(owner), fallback); err != nil {
		t.Fatal(err)
	}
	var ownerID, botRole string
	if err := pool.QueryRow(context.Background(), `SELECT owner_id FROM spaces WHERE id = $1`, spaceID).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(context.Background(), `SELECT role FROM space_members WHERE space_id = $1 AND user_id = $2`, spaceID, bot).Scan(&botRole); err != nil {
		t.Fatal(err)
	}
	if ownerID != fallback || botRole != "bot" {
		t.Errorf("after the owner left: owner %s (want %s), bot's role %s", ownerID, fallback, botRole)
	}
}
