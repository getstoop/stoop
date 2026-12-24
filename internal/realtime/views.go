package realtime

import (
	"context"
	"slices"
	"sync"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
)

// The socket subscription owns the view. A background tab leaving after a
// different tab has taken focus must not evict the new one.
type channelView struct {
	owner          *events.Subscription
	space, channel string
	app            bool
}

type viewState struct {
	mu     sync.Mutex
	active map[string]channelView
	lookup func(context.Context, string, string) (public, app bool, err error)
}

// SetViewLookup wires channel visibility before serving. A socket's space
// subscriptions already establish membership. Never resolve on pointer moves.
func (g *Gateway) SetViewLookup(lookup func(context.Context, string, string) (bool, bool, error)) {
	g.views.lookup = lookup
}

func cursorTopic(id string) string { return "app-pointer:" + id }

func viewEvent(v *realtimev1.Viewing) *realtimev1.ServerEvent {
	return events.Stamp(&realtimev1.ServerEvent{Payload: &realtimev1.ServerEvent_Viewing{Viewing: v}})
}

func (g *Gateway) viewSnapshot(spaces []string) []*realtimev1.Viewing {
	g.views.mu.Lock()
	defer g.views.mu.Unlock()
	var list []*realtimev1.Viewing
	for user, view := range g.views.active {
		if slices.Contains(spaces, view.space) {
			list = append(list, &realtimev1.Viewing{SpaceId: view.space, ChannelId: view.channel, UserId: user})
		}
	}
	return list
}

func (g *Gateway) viewChannel(ctx context.Context, user string, sub *events.Subscription, hint *realtimev1.Viewing) {
	space, channel := hint.SpaceId, hint.ChannelId
	if channel == "" {
		g.leaveView(user, sub, space, "")
		return
	}
	if g.views.lookup == nil || !sub.Has(events.SpaceTopic(space)) || !rowid.Is(channel) {
		return
	}
	public, app, err := g.views.lookup(ctx, space, channel)
	if err != nil || !public {
		return
	}

	g.views.mu.Lock()
	defer g.views.mu.Unlock()
	next := channelView{sub, space, channel, app}
	prev := g.views.active[user]
	if prev == next {
		return
	}
	if prev.app {
		prev.owner.Remove(cursorTopic(prev.channel))
	}
	if prev.space != "" && prev.space != space {
		g.bus.Publish(events.SpaceTopic(prev.space), viewEvent(&realtimev1.Viewing{SpaceId: prev.space, UserId: user}))
	}
	if app {
		sub.Add(cursorTopic(channel))
	}
	if g.views.active == nil {
		g.views.active = make(map[string]channelView)
	}
	g.views.active[user] = next
	g.bus.Publish(events.SpaceTopic(space), viewEvent(&realtimev1.Viewing{SpaceId: space, ChannelId: channel, UserId: user}))
}

func (g *Gateway) leaveView(user string, sub *events.Subscription, space, channel string) {
	g.views.mu.Lock()
	defer g.views.mu.Unlock()
	prev := g.views.active[user]
	if prev.owner != sub || (space != "" && prev.space != space) || (channel != "" && prev.channel != channel) {
		return
	}
	delete(g.views.active, user)
	if prev.app {
		sub.Remove(cursorTopic(prev.channel))
	}
	g.bus.Publish(events.SpaceTopic(prev.space), viewEvent(&realtimev1.Viewing{SpaceId: prev.space, UserId: user}))
}

func (g *Gateway) relayPointer(user string, sub *events.Subscription, pointer *realtimev1.AppPointer) {
	if pointer.X < 0 || pointer.X > 10000 || pointer.Y < 0 || pointer.Y > 10000 || pointer.Anchor < 0 || pointer.Anchor > 4095 {
		return
	}
	g.views.mu.Lock()
	defer g.views.mu.Unlock()
	view := g.views.active[user]
	if !view.app || view.owner != sub || view.channel != pointer.ChannelId {
		return
	}
	point := &realtimev1.AppPointer{UserId: user, ChannelId: view.channel, X: pointer.X, Y: pointer.Y, Anchor: pointer.Anchor, Hidden: pointer.Hidden}
	g.bus.Publish(cursorTopic(view.channel), events.Stamp(&realtimev1.ServerEvent{Payload: &realtimev1.ServerEvent_AppPointer{AppPointer: point}}))
}
