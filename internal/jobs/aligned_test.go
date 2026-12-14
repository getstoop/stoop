package jobs

import (
	"context"
	"testing"
	"time"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

func TestNextBoundary(t *testing.T) {
	onTheMinute := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	fortyFive := time.Time{}.Add(1_000_000 * 45 * time.Second)
	for _, tc := range []struct {
		name  string
		now   time.Time
		every time.Duration
		want  time.Time
	}{
		{"exactly on a boundary", onTheMinute, time.Minute, onTheMinute.Add(time.Minute)},
		{"just after one", onTheMinute.Add(time.Microsecond), time.Minute, onTheMinute.Add(time.Minute)},
		{"just before one", onTheMinute.Add(-time.Microsecond), time.Minute, onTheMinute},
		{"another zone, same instant", onTheMinute.Add(20 * time.Second).In(time.FixedZone("plus-five-thirty", 5*3600+1800)), time.Minute, onTheMinute.Add(time.Minute)},
		{"a quarter hour", onTheMinute.Add(16 * time.Minute), 15 * time.Minute, onTheMinute.Add(30 * time.Minute)},
		{"45 s on a boundary", fortyFive, 45 * time.Second, fortyFive.Add(45 * time.Second)},
		{"45 s between boundaries", fortyFive.Add(10 * time.Second), 45 * time.Second, fortyFive.Add(45 * time.Second)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := nextBoundary(tc.now, tc.every); !got.Equal(tc.want) {
				t.Errorf("nextBoundary(%v, %v) = %v, want %v", tc.now, tc.every, got, tc.want)
			}
		})
	}
}

// An Aligned kind's next_due after a run is the next boundary, and a run
// that starts late is followed by one run at the next boundary, not a
// burst of the ones it missed.
func TestAlignedScheduleRunsOnTheClock(t *testing.T) {
	pool := dbtest.New(t)
	clock := newFakeClock()
	ctx := context.Background()
	service, registry := newTestService(pool, clock, testConfig())
	Register(registry, "tick", func(context.Context, *Job, NoArgs) error { return nil }, Options{Aligned: true})
	if err := service.Schedule(ctx, "tick", time.Minute); err != nil {
		t.Fatal(err)
	}
	if row := readSchedule(t, pool, "tick"); !row.NextDue.Equal(clock.Now().Add(ScheduleLead)) {
		t.Fatalf("new row due at %v, want now + lead", row.NextDue)
	}
	countTicks := func() int64 { return countRows(t, pool, `SELECT count(*) FROM jobs WHERE kind = 'tick'`) }
	expectOnBoundary := func(what string) {
		t.Helper()
		next := readSchedule(t, pool, "tick").NextDue
		now := clock.Now()
		if !next.Equal(now.Truncate(time.Minute).Add(time.Minute)) || next.UTC().Second() != 0 || next.Nanosecond() != 0 {
			t.Errorf("%s: next_due = %v at now %v, want the next whole minute", what, next, now)
		}
	}

	startDispatcher(t, service)
	clock.Advance(ScheduleLead + 17*time.Second)
	waitFor(t, "the first run", func() bool {
		return countRows(t, pool, `SELECT count(*) FROM jobs WHERE kind = 'tick' AND state = 'succeeded'`) == 1
	})
	expectOnBoundary("after the first run")

	// Five minutes late: one run, then the next boundary.
	clock.Advance(5*time.Minute + 3*time.Second)
	waitFor(t, "the late run", func() bool { return countTicks() == 2 })
	expectOnBoundary("after the late run")
	time.Sleep(5 * testConfig().Poll)
	if got := countTicks(); got != 2 {
		t.Errorf("%d runs after a late one, want 2", got)
	}
}

// Schedule pulls an existing row onto the next boundary for an Aligned
// kind, and to now + every for the others, as before.
func TestScheduleAlignsAnExistingRow(t *testing.T) {
	pool := dbtest.New(t)
	clock := newFakeClock()
	ctx := context.Background()
	noop := func(context.Context, *Job, NoArgs) error { return nil }
	old, oldRegistry := newTestService(pool, clock, testConfig())
	Register(oldRegistry, "aligned", noop, Options{})
	Register(oldRegistry, "plain", noop, Options{})
	for _, kind := range []string{"aligned", "plain"} {
		if err := old.Schedule(ctx, kind, time.Hour); err != nil {
			t.Fatal(err)
		}
	}

	clock.Advance(7 * time.Second)
	upgraded, registry := newTestService(pool, clock, testConfig())
	Register(registry, "aligned", noop, Options{Aligned: true})
	Register(registry, "plain", noop, Options{})
	for _, kind := range []string{"aligned", "plain"} {
		if err := upgraded.Schedule(ctx, kind, time.Minute); err != nil {
			t.Fatal(err)
		}
	}
	now := clock.Now()
	if row := readSchedule(t, pool, "aligned"); !row.NextDue.Equal(nextBoundary(now, time.Minute)) {
		t.Errorf("aligned row due at %v, want the next minute after %v", row.NextDue, now)
	}
	if row := readSchedule(t, pool, "plain"); !row.NextDue.Equal(now.Add(time.Minute)) {
		t.Errorf("plain row due at %v, want now + 1m", row.NextDue)
	}
}
