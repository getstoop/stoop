package jobs

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The wake tests run on the real clock with an hour's poll, so only the
// due timer can run what they wait for in time.
const (
	wakeLead  = 300 * time.Millisecond
	wakeSlack = 1500 * time.Millisecond
)

func newWakeService(pool *pgxpool.Pool, workers int) (*Service, *Registry) {
	cfg := testConfig()
	cfg.Workers = workers
	cfg.Poll = time.Hour
	cfg.ShutdownGrace = 200 * time.Millisecond
	registry := NewRegistry()
	return New(pool, registry, cfg, quietLogger()), registry
}

// ranAt registers kind on registry and returns a channel that receives
// the time each run of it starts.
func ranAt(registry *Registry, kind string) <-chan time.Time {
	ran := make(chan time.Time, 4)
	Register(registry, kind, func(context.Context, *Job, NoArgs) error {
		ran <- time.Now()
		return nil
	}, Options{})
	return ran
}

func expectRunNear(t *testing.T, ran <-chan time.Time, due time.Time) {
	t.Helper()
	select {
	case at := <-ran:
		if at.Before(due) {
			t.Errorf("ran %v before it was due", due.Sub(at))
		}
		if late := at.Sub(due); late > wakeSlack {
			t.Errorf("ran %v after it was due", late)
		}
	case <-time.After(wakeLead + waitTimeout):
		t.Fatal("never ran")
	}
}

func TestDispatcherWakesWhenAQueuedRowFallsDue(t *testing.T) {
	pool := dbtest.New(t)
	service, registry := newWakeService(pool, 2)
	ran := ranAt(registry, "soon")
	listened := make(chan struct{}, 1)
	service.listening = func() {
		select {
		case listened <- struct{}{}:
		default:
		}
	}
	startDispatcher(t, service)
	<-listened

	due := time.Now().Add(wakeLead)
	if _, err := service.EnqueueAt(context.Background(), "soon", nil, due); err != nil {
		t.Fatal(err)
	}
	expectRunNear(t, ran, due)
}

func TestDispatcherWakesWhenAScheduleFallsDue(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	service, registry := newWakeService(pool, 2)
	ran := ranAt(registry, "tick")
	if err := service.Schedule(ctx, "tick", time.Hour); err != nil {
		t.Fatal(err)
	}
	due := time.Now().Add(wakeLead).Truncate(time.Microsecond)
	if _, err := pool.Exec(ctx, `UPDATE job_schedules SET next_due = $1 WHERE kind = 'tick'`, due); err != nil {
		t.Fatal(err)
	}
	startDispatcher(t, service)
	expectRunNear(t, ran, due)
}

// A row that is due but cannot be leased (here, no free worker) is never
// the reason for the timer, so it does not spin the dispatcher.
func TestDueRowItCannotLeaseDoesNotSpinTheDispatcher(t *testing.T) {
	pool := dbtest.New(t)
	service, registry := newWakeService(pool, 1)
	release := make(chan struct{})
	Register(registry, "blocks", func(context.Context, *Job, NoArgs) error {
		<-release
		return nil
	}, Options{})
	var passes atomic.Int64
	service.passed = func() { passes.Add(1) }
	first := mustEnqueue(t, service, "blocks", nil)
	second := mustEnqueue(t, service, "blocks", nil)
	stop := startDispatcher(t, service)
	defer stop()
	defer close(release)

	held, waiting := first, second
	waitFor(t, "one job to run", func() bool {
		if readJob(t, pool, second).State == string(StateRunning) {
			held, waiting = second, first
		}
		return readJob(t, pool, held).State == string(StateRunning)
	})
	time.Sleep(100 * time.Millisecond)
	before := passes.Load()
	time.Sleep(500 * time.Millisecond)
	if extra := passes.Load() - before; extra > 2 {
		t.Errorf("%d passes in half a second while a due row waited for a worker", extra)
	}
	if row := readJob(t, pool, waiting); row.State != string(StateQueued) {
		t.Errorf("waiting job is %s, want queued", row.State)
	}
}
