package chat

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// guardedUsers is tableUsers that fails the test when it is asked while
// a connection is held: inside a transaction its read would need a
// second one, which a busy pool may never give.
type guardedUsers struct {
	tableUsers
	t *testing.T
}

func (users guardedUsers) GetUsers(ctx context.Context, ids []string) ([]UserRecord, error) {
	if held := users.pool.Stat().AcquiredConns(); held != 0 {
		users.t.Errorf("the directory was asked with %d connections held", held)
	}
	return users.tableUsers.GetUsers(ctx, ids)
}

func guardDirectory(t *testing.T, svc *Service, pool *pgxpool.Pool) {
	t.Helper()
	svc.users = guardedUsers{tableUsers{pool}, t}
}

func deactivate(t *testing.T, pool *pgxpool.Pool, person context.Context) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), "UPDATE users SET deactivated_at = now() WHERE id = $1", authctx.UserID(person)); err != nil {
		t.Fatal(err)
	}
}

// itemsOf counts a person's activity items straight from the table.
func itemsOf(t *testing.T, pool *pgxpool.Pool, person context.Context) int {
	t.Helper()
	var items int
	if err := pool.QueryRow(context.Background(), "SELECT count(*) FROM activity_items WHERE user_id = $1", authctx.UserID(person)).Scan(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

// An event's start and change lines tell nobody deactivated, and the
// people going are looked up before the line's transaction.
func TestEventLinesSkipDeactivatedGoers(t *testing.T) {
	fixture := newSystemRows(t)
	starting := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Movie night"})
	cancelled := fixture.event(fixture.ada, &chatv1.CreateEventRequest{Title: "Picnic"})
	for _, card := range []*chatv1.Message{starting, cancelled} {
		fixture.answer(fixture.bea, card.Id, going)
		fixture.answer(fixture.cat, card.Id, going)
	}
	deactivate(t, fixture.pool, fixture.bea)
	guardDirectory(t, fixture.svc, fixture.pool)

	if _, err := fixture.svc.CancelEvent(fixture.ada, connect.NewRequest(&chatv1.CancelEventRequest{MessageId: cancelled.Id})); err != nil {
		t.Fatal(err)
	}
	if bea, cat := itemsOf(t, fixture.pool, fixture.bea), itemsOf(t, fixture.pool, fixture.cat); bea != 0 || cat != 1 {
		t.Errorf("after the cancel: bea %d items, cat %d; want 0 and 1", bea, cat)
	}
	if report := fixture.startEvents(startOf(starting)); report.Delivered != 1 {
		t.Fatalf("start: %s, want one delivered", describeStarts(report))
	}
	if bea, cat := itemsOf(t, fixture.pool, fixture.bea), itemsOf(t, fixture.pool, fixture.cat); bea != 0 || cat != 2 {
		t.Errorf("after the start: bea %d items, cat %d; want 0 and 2", bea, cat)
	}
}

// A poll and its closing row in a group conversation tell nobody
// deactivated, and the people are looked up before the transaction.
func TestPollInAConversationSkipsDeactivated(t *testing.T) {
	fixture := newSystemRows(t)
	beaID, catID := authctx.UserID(fixture.bea), authctx.UserID(fixture.cat)
	opened, err := fixture.svc.OpenDirectMessage(fixture.ada, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{beaID, catID}}))
	if err != nil {
		t.Fatal(err)
	}
	deactivate(t, fixture.pool, fixture.bea)
	guardDirectory(t, fixture.svc, fixture.pool)

	poll, err := fixture.svc.CreatePoll(fixture.ada, connect.NewRequest(&chatv1.CreatePollRequest{
		ChannelId: opened.Msg.DirectMessage.Channel.Id, Question: "Pizza?", Options: []string{"Yes", "No"},
	}))
	if err != nil {
		t.Fatal(err)
	}
	if bea, cat := itemsOf(t, fixture.pool, fixture.bea), itemsOf(t, fixture.pool, fixture.cat); bea != 0 || cat != 1 {
		t.Errorf("after the poll: bea %d items, cat %d; want 0 and 1", bea, cat)
	}
	if _, err := fixture.svc.ClosePoll(fixture.ada, connect.NewRequest(&chatv1.ClosePollRequest{MessageId: poll.Msg.Message.Id})); err != nil {
		t.Fatal(err)
	}
	if bea, cat := itemsOf(t, fixture.pool, fixture.bea), itemsOf(t, fixture.pool, fixture.cat); bea != 0 || cat != 2 {
		t.Errorf("after the close: bea %d items, cat %d; want 0 and 2", bea, cat)
	}
}
