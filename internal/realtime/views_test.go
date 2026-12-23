package realtime_test

import (
	"context"
	"testing"
	"time"

	"github.com/coder/websocket"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/realtime"
	"github.com/getstoop/stoop/internal/rowid"
)

func TestChannelViewsAndPointers(t *testing.T) {
	app, text, private := rowid.New(), rowid.New(), rowid.New()
	_, _, srv := newTestGateway(t, fakeMembers{"ada": {"club"}, "bea": {"club"}, "cat": {"club"}, "dan": {"elsewhere"}}, fakeVoiceChannels{}, func(g *realtime.Gateway) {
		g.SetViewLookup(func(_ context.Context, space, id string) (bool, bool, error) {
			return space == "club" && (id == app || id == text), id == app, nil
		})
	})
	view := func(c *client, id string) {
		c.send(&realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_Viewing{Viewing: &realtimev1.Viewing{SpaceId: "club", ChannelId: id, UserId: "spoof"}}})
	}
	move := func(c *client, id string, x int32) {
		c.send(&realtimev1.ClientEvent{Payload: &realtimev1.ClientEvent_AppPointer{AppPointer: &realtimev1.AppPointer{ChannelId: id, UserId: "spoof", X: x, Y: 2900, Anchor: 1}}})
	}
	checkView := func(viewer *client, person, id string) {
		t.Helper()
		view := viewer.waitFor(func(e *realtimev1.ServerEvent) bool { return e.GetViewing() != nil }).GetViewing()
		if view == nil || view.UserId != person || view.ChannelId != id {
			t.Fatalf("want %s in %q, got %v", person, id, view)
		}
	}
	ready := func(viewer *client) []*realtimev1.Viewing {
		t.Helper()
		hello := viewer.next(time.Second).GetReady()
		if hello == nil {
			t.Fatal("missing ready")
		}
		return hello.Viewers
	}
	ada := dial(t, srv, "ada")
	ready(ada)
	view(ada, private)
	view(ada, app)
	checkView(ada, "ada", app)
	dan := dial(t, srv, "dan")
	if len(ready(dan)) != 0 {
		t.Fatal("cross-space snapshot")
	}
	if online := dan.next(time.Second).GetPresenceChanged(); online.GetUserId() != "dan" {
		t.Fatal("expected initial presence")
	}
	view(dan, app)
	bea := dial(t, srv, "bea")
	if viewers := ready(bea); len(viewers) != 1 || viewers[0].UserId != "ada" || viewers[0].ChannelId != app {
		t.Fatalf("bad initial viewers %v", viewers)
	}
	view(bea, app)
	checkView(ada, "bea", app)
	cat := dial(t, srv, "cat")
	ready(cat)
	view(cat, text)
	checkView(ada, "cat", text)
	checkView(cat, "cat", text)
	checkView(bea, "bea", app)
	checkView(bea, "cat", text)
	move(cat, app, 1)
	move(ada, text, 2)
	move(ada, app, 10001)
	move(ada, app, 4100)
	point := bea.waitFor(func(e *realtimev1.ServerEvent) bool { return e.GetAppPointer() != nil }).GetAppPointer()
	if point == nil || point.UserId != "ada" || point.ChannelId != app || point.X != 4100 || point.Anchor != 1 {
		t.Fatalf("bad pointer %v", point)
	}
	if ev := cat.next(100 * time.Millisecond); ev != nil {
		t.Fatalf("unrelated channel saw %v", ev)
	}
	if ev := dan.next(100 * time.Millisecond); ev != nil {
		t.Fatalf("unrelated space saw %v", ev)
	}

	// Foreground tab takes over. Neither departure nor motion from the old tab counts.
	second := dial(t, srv, "ada")
	ready(second)
	view(second, text)
	checkView(bea, "ada", text)
	view(ada, "")
	move(ada, app, 1)
	_ = ada.conn.Close(websocket.StatusNormalClosure, "")
	if event := bea.next(100 * time.Millisecond); event != nil {
		t.Fatalf("stale tab affected current view: %v", event)
	}
	_ = second.conn.Close(websocket.StatusNormalClosure, "")
	checkView(bea, "ada", "")
}
