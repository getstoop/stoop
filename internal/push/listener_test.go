package push

import (
	"context"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/events"
)

// watching is whether the listener's subscription holds the person's
// topic.
func (s *Service) watching(userID string) bool {
	s.listener.mu.Lock()
	defer s.listener.mu.Unlock()
	return s.listener.sub != nil && s.listener.sub.Has(events.UserTopic(userID))
}

// Each rule, alone, keeps an item that would otherwise be queued from
// being queued.
func TestEachRuleSkips(t *testing.T) {
	cases := []struct {
		name string
		edit func(*rig, *chatv1.ActivityItem)
	}{
		{"born read", func(_ *rig, item *chatv1.ActivityItem) { item.ReadAt = timestamppb.Now() }},
		{"muted", func(_ *rig, item *chatv1.ActivityItem) { item.Muted = true }},
		{"push off", func(bench *rig, _ *chatv1.ActivityItem) { bench.svc.UsePolicy(offPolicy{}) }},
		{"do not disturb", func(bench *rig, _ *chatv1.ActivityItem) { bench.accounts.dnd = true }},
		{"kind not wanted", func(_ *rig, item *chatv1.ActivityItem) {
			item.Kind = chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY
		}},
		{"live socket", func(bench *rig, _ *chatv1.ActivityItem) { bench.sockets.connected[bench.sessionID] = true }},
		{"active elsewhere", func(bench *rig, _ *chatv1.ActivityItem) { bench.sockets.active["session:laptop"] = bench.user }},
		{"expired session", func(bench *rig, _ *chatv1.ActivityItem) { bench.accounts.expired[bench.sessionID] = true }},
		// Deactivated, its session row not yet revoked.
		{"deactivated account", func(bench *rig, _ *chatv1.ActivityItem) { bench.accounts.deactivated = true }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			bench := newRig(t)
			item := mention()
			tc.edit(bench, item)
			if err := bench.svc.itemHeard(context.Background(), bench.user, item); err != nil {
				t.Fatal(err)
			}
			if queued := bench.jobs.taken(); len(queued) != 0 {
				t.Errorf("%d deliveries queued, want none", len(queued))
			}
		})
	}

	bench := newRig(t)
	before := time.Now()
	if err := bench.svc.itemHeard(context.Background(), bench.user, mention()); err != nil {
		t.Fatal(err)
	}
	queued := bench.jobs.taken()
	if len(queued) != 1 {
		t.Fatalf("%d deliveries queued with no rule against it, want 1", len(queued))
	}
	args := queued[0]
	if args.SubscriptionID != bench.subID || args.Item.UserID != bench.user || args.Item.ID != mention().Id {
		t.Errorf("args = %+v", args)
	}
	if ttl := args.Expires.Sub(before); ttl < 23*time.Hour || ttl > 25*time.Hour {
		t.Errorf("expires %s after hearing, want a day", ttl)
	}
}

// Only the session with the live socket is skipped: another device of
// the same person still gets it.
func TestLiveSocketSkipsOnlyItsSession(t *testing.T) {
	bench := newRig(t)
	bench.sockets.connected[bench.sessionID] = true
	phone, _ := bench.session2(t)
	if err := bench.svc.itemHeard(context.Background(), bench.user, mention()); err != nil {
		t.Fatal(err)
	}
	queued := bench.jobs.taken()
	if len(queued) != 1 || queued[0].SubscriptionID == bench.subID || queued[0].SubscriptionID != phone {
		t.Errorf("queued %+v, want only the other device's", queued)
	}
}

// Use on one device quiets the person's other devices, never itself.
func TestActiveElsewhere(t *testing.T) {
	bench := newRig(t)
	laptop, laptopSession := bench.subID, bench.sessionID
	phone, _ := bench.session2(t)
	heard := func() []string {
		t.Helper()
		bench.jobs.mu.Lock()
		bench.jobs.queued = nil
		bench.jobs.mu.Unlock()
		if err := bench.svc.itemHeard(context.Background(), bench.user, mention()); err != nil {
			t.Fatal(err)
		}
		var to []string
		for _, args := range bench.jobs.taken() {
			to = append(to, args.SubscriptionID)
		}
		slices.Sort(to)
		return to
	}
	both := []string{laptop, phone}
	slices.Sort(both)

	// Nobody in use: both get it.
	if to := heard(); !slices.Equal(to, both) {
		t.Errorf("nobody in use: queued for %v, want both devices", to)
	}

	// The laptop in use with its socket open: the phone is skipped for
	// the use, the laptop for its socket.
	bench.sockets.active[laptopSession] = bench.user
	bench.sockets.connected[laptopSession] = true
	if to := heard(); len(to) != 0 {
		t.Errorf("laptop in use: queued for %v, want none", to)
	}

	// Someone else's use quiets nobody here.
	bench.sockets.active["session:other"] = "0193a5b2-0000-7000-8000-00000000ffff"

	// Its own use alone does not skip a device: only its socket does.
	delete(bench.sockets.connected, laptopSession)
	if to := heard(); !slices.Equal(to, []string{laptop}) {
		t.Errorf("own use only: queued for %v, want only the laptop", to)
	}

	// The socket still open but no use reported: the phone gets it.
	delete(bench.sockets.active, laptopSession)
	bench.sockets.connected[laptopSession] = true
	if to := heard(); !slices.Equal(to, []string{phone}) {
		t.Errorf("laptop idle: queued for %v, want only the phone", to)
	}
}

// Without a gateway wired nothing reads as in use.
func TestNoSocketsQueues(t *testing.T) {
	bench := newRig(t)
	bench.svc.UseSockets(nil)
	if err := bench.svc.itemHeard(context.Background(), bench.user, mention()); err != nil {
		t.Fatal(err)
	}
	if queued := bench.jobs.taken(); len(queued) != 1 {
		t.Errorf("%d deliveries queued, want 1", len(queued))
	}
}

// The listener hears a registered person's topic, including someone who
// registers after it started, and nobody else's.
func TestListenerHearsRegisteredPeople(t *testing.T) {
	bench := newRig(t)
	bus := events.NewInProcBus()
	bench.svc.UseSending(bus, bench.accounts, fakeChat{}, bench.jobs, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go bench.svc.RunListener(ctx)
	waitFor(t, func() bool { return bench.svc.watching(bench.user) })

	publish := func(userID string) {
		bus.Publish(events.UserTopic(userID), events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_ActivityItemCreated{
				ActivityItemCreated: &realtimev1.ActivityItemCreated{Item: mention(), UserId: userID},
			},
		}))
	}
	publish("0193a5b2-0000-7000-8000-00000000ffff")
	publish(bench.user)
	waitFor(t, func() bool { return len(bench.jobs.taken()) == 1 })

	// A second registration on another device adds nothing to watch, and
	// is heard on the topic already watched.
	bench.session2(t)
	publish(bench.user)
	waitFor(t, func() bool { return len(bench.jobs.taken()) == 3 })
	for _, args := range bench.jobs.taken() {
		if args.Item.UserID != bench.user {
			t.Errorf("queued for %s", args.Item.UserID)
		}
	}
}

// session2 signs ada in on a second device registered for mentions, and
// returns that subscription's id.
func (bench *rig) session2(t *testing.T) (string, string) {
	t.Helper()
	ctx, session := bench.session(t)
	req := validRegistration(t)
	req.Endpoint = bench.relay.server.URL + "/push/device-2"
	if _, err := bench.svc.RegisterPushSubscription(ctx, connect.NewRequest(req)); err != nil {
		t.Fatal(err)
	}
	var id string
	if err := bench.pool.QueryRow(context.Background(),
		`SELECT id FROM push_subscriptions WHERE credential_id = $1`, session).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id, session
}

func waitFor(t *testing.T, done func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !done() {
		if time.Now().After(deadline) {
			t.Fatal("timed out")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// A report is pushed to a device that lists the kind, and held by do not
// disturb like any item; a device that does not list it (an app from
// before reports) is sent nothing.
func TestReportRules(t *testing.T) {
	wantsReports := func(bench *rig) {
		bench.updateKinds(t, chatv1.ActivityKind_ACTIVITY_KIND_MENTION, chatv1.ActivityKind_ACTIVITY_KIND_REPORT)
	}
	cases := []struct {
		name   string
		edit   func(*rig)
		queued int
	}{
		{"wanted", wantsReports, 1},
		{"do not disturb", func(bench *rig) { wantsReports(bench); bench.accounts.dnd = true }, 0},
		{"active elsewhere", func(bench *rig) { wantsReports(bench); bench.sockets.active["session:laptop"] = bench.user }, 0},
		{"kind not listed", func(*rig) {}, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			bench := newRig(t)
			tc.edit(bench)
			if err := bench.svc.itemHeard(context.Background(), bench.user, report()); err != nil {
				t.Fatal(err)
			}
			queued := bench.jobs.taken()
			if len(queued) != tc.queued {
				t.Fatalf("%d deliveries queued, want %d", len(queued), tc.queued)
			}
			if tc.queued == 1 && (queued[0].Item.ChannelID != "" || queued[0].Item.MessageID != "" || queued[0].Item.SpaceID != report().SpaceId) {
				t.Errorf("item facts = %+v", queued[0].Item)
			}
		})
	}
}

// A person report goes by the same rules: pushed to a device that lists
// its kind, held by do not disturb, a connected socket and use on another
// device, and sent nothing where the kind is not listed (an app from
// before person reports).
func TestUserReportRules(t *testing.T) {
	wantsUserReports := func(bench *rig) {
		bench.updateKinds(t, chatv1.ActivityKind_ACTIVITY_KIND_MENTION, chatv1.ActivityKind_ACTIVITY_KIND_USER_REPORT)
	}
	cases := []struct {
		name   string
		edit   func(*rig)
		queued int
	}{
		{"wanted", wantsUserReports, 1},
		{"do not disturb", func(bench *rig) { wantsUserReports(bench); bench.accounts.dnd = true }, 0},
		{"connected", func(bench *rig) { wantsUserReports(bench); bench.sockets.connected[bench.sessionID] = true }, 0},
		{"active elsewhere", func(bench *rig) { wantsUserReports(bench); bench.sockets.active["session:laptop"] = bench.user }, 0},
		{"kind not listed", func(bench *rig) {
			bench.updateKinds(t, chatv1.ActivityKind_ACTIVITY_KIND_MENTION, chatv1.ActivityKind_ACTIVITY_KIND_REPORT)
		}, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			bench := newRig(t)
			tc.edit(bench)
			if err := bench.svc.itemHeard(context.Background(), bench.user, userReport()); err != nil {
				t.Fatal(err)
			}
			queued := bench.jobs.taken()
			if len(queued) != tc.queued {
				t.Fatalf("%d deliveries queued, want %d", len(queued), tc.queued)
			}
			if tc.queued == 1 {
				facts := queued[0].Item
				if facts.Kind != 6 || facts.SpaceID != "" || facts.ChannelID != "" || facts.MessageID != "" || facts.ThreadRootID != "" {
					t.Errorf("item facts = %+v", facts)
				}
			}
		})
	}
}
