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

// refuseInserts makes every insert into table fail, as a broken write would.
func refuseInserts(t *testing.T, pool *pgxpool.Pool, table string) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), `
		CREATE FUNCTION refuse_insert() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'refused by the test';
		END $$;
		CREATE TRIGGER refuse_insert BEFORE INSERT ON `+table+` FOR EACH ROW EXECUTE FUNCTION refuse_insert();`); err != nil {
		t.Fatal(err)
	}
}

func messageCount(t *testing.T, pool *pgxpool.Pool, channelID string) int {
	t.Helper()
	var count int
	if err := pool.QueryRow(context.Background(),
		`SELECT count(*) FROM messages WHERE channel_id = $1`, channelID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

// mentionSpace is casey's space with ada in it, and a subscription to its
// events.
func mentionSpace(t *testing.T) (*pgxpool.Pool, *chat.Service, context.Context, string, *events.Subscription, string) {
	t.Helper()
	pool, bus, svc := newTestService(t)
	casey := newUser(t, pool, "casey", authctx.RoleMember)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	created, err := svc.CreateSpace(casey, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	noWelcome(t, svc, casey, created.Msg.Space.Id)
	joinSpace(t, svc, casey, created.Msg.Space.Id, ada)
	spaceEvents := bus.Subscribe(events.SpaceTopic(created.Msg.Space.Id))
	t.Cleanup(spaceEvents.Close)
	return pool, svc, casey, created.Msg.DefaultChannel.Id, spaceEvents, mentionOf(ada)
}

// The activity a message raises is saved with it: when an item fails to
// write, nothing of the send is kept and nobody is told, whichever step
// raised it.
func TestFailedActivityRollsBackTheSend(t *testing.T) {
	pool, bus, svc := newTestService(t)
	casey := newUser(t, pool, "casey", authctx.RoleMember)
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	created, err := svc.CreateSpace(casey, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID, channelID := created.Msg.Space.Id, created.Msg.DefaultChannel.Id
	joinSpace(t, svc, casey, spaceID, ada)
	asked, err := svc.SendMessage(ada, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "who has the ladder?"}))
	if err != nil {
		t.Fatal(err)
	}
	conversation := openDM(t, svc, casey, authctx.UserID(ada)).Channel.Id
	refuseInserts(t, pool, "activity_items")
	heard := bus.Subscribe(events.SpaceTopic(spaceID), events.UserTopic(authctx.UserID(ada)), events.UserTopic(authctx.UserID(casey)))
	defer heard.Close()

	for name, req := range map[string]*chatv1.SendMessageRequest{
		"a mention":        {ChannelId: channelID, Content: "hey " + mentionOf(ada)},
		"a quote":          {ChannelId: channelID, Content: "me", ReplyToMessageId: asked.Msg.Message.Id},
		"a thread reply":   {ChannelId: channelID, Content: "me", ThreadRootId: asked.Msg.Message.Id},
		"a direct message": {ChannelId: conversation, Content: "hey"},
	} {
		before := messageCount(t, pool, req.ChannelId)
		if _, err := svc.SendMessage(casey, connect.NewRequest(req)); err == nil {
			t.Errorf("%s: the failed activity write was not reported", name)
		}
		if count := messageCount(t, pool, req.ChannelId); count != before {
			t.Errorf("%s: %d messages after a failed send, want %d", name, count, before)
		}
	}
	noEvent(t, heard)
}

// A mention row belongs to the message: when it fails to write, nothing
// of the send is kept and nobody is told.
func TestFailedMentionRollsBackTheSend(t *testing.T) {
	pool, svc, casey, channelID, spaceEvents, adaMention := mentionSpace(t)
	refuseInserts(t, pool, "message_mentions")

	if _, err := svc.SendMessage(casey, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: channelID, Content: "hey " + adaMention,
	})); err == nil {
		t.Fatal("the failed mention write was not reported")
	}
	if count := messageCount(t, pool, channelID); count != 0 {
		t.Errorf("%d messages in the channel after a failed send, want 0", count)
	}
	noEvent(t, spaceEvents)
}
