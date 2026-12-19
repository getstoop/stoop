package chat_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// A rename or a (de)activation tells each of the person's spaces, their
// own devices, and whoever is in a conversation with them without
// sharing a space; someone who shares a space hears it there only.
func TestAnnounceMemberUpdated(t *testing.T) {
	fixture := newPrivateFixture(t)
	beaID := authctx.UserID(fixture.bea)
	dan := newUser(t, fixture.pool, "dan", authctx.RoleMember)
	danID := authctx.UserID(dan)
	ctx := context.Background()
	// dan shares a conversation with bea and no space.
	channelID := uuid.NewString()
	if _, err := fixture.pool.Exec(ctx,
		`INSERT INTO channels (id, space_id, name, kind, dm_key) VALUES ($1, NULL, '', 3, $2)`,
		channelID, beaID+":"+danID); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.pool.Exec(ctx,
		`INSERT INTO dm_members (channel_id, user_id) VALUES ($1, $2), ($1, $3)`, channelID, beaID, danID); err != nil {
		t.Fatal(err)
	}
	// cal shares one with bea and the space too.
	if _, err := fixture.svc.OpenDirectMessage(fixture.cal, connect.NewRequest(&chatv1.OpenDirectMessageRequest{
		UserIds: []string{beaID},
	})); err != nil {
		t.Fatal(err)
	}
	space := fixture.bus.Subscribe(events.SpaceTopic(fixture.spaceID))
	defer space.Close()
	own := fixture.bus.Subscribe(events.UserTopic(beaID))
	defer own.Close()
	partner := fixture.bus.Subscribe(events.UserTopic(danID))
	defer partner.Close()
	cal := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(fixture.cal)))
	defer cal.Close()

	fixture.svc.AnnounceMemberUpdated(ctx, beaID)

	for name, sub := range map[string]*events.Subscription{"space": space, "own devices": own, "conversation partner": partner} {
		select {
		case ev := <-sub.Events():
			updated := ev.GetMemberUpdated()
			if updated == nil || updated.UserId != beaID {
				t.Errorf("%s heard %v, want member_updated for bea", name, ev)
			}
		case <-time.After(2 * time.Second):
			t.Errorf("%s heard nothing", name)
		}
	}
	noEvent(t, cal)
}
