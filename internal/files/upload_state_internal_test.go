package files

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"log/slog"
	"path/filepath"
	"testing"
	"time"

	"github.com/getstoop/stoop/internal/blob"
)

// slowStore holds every OpenRange until release closes.
type slowStore struct {
	blob.Store
	release chan struct{}
}

func (store slowStore) OpenRange(ctx context.Context, key string, offset, length int64) (io.ReadCloser, blob.Stat, error) {
	<-store.release
	return store.Store.OpenRange(ctx, key, offset, length)
}

// A hash rebuild outlives the request that began it: the request gives
// up, the read carries on, and the next request takes its result.
func TestHashRebuildOutlivesItsRequest(t *testing.T) {
	store, err := blob.NewFS(filepath.Join(t.TempDir(), "data"))
	if err != nil {
		t.Fatal(err)
	}
	data := bytes.Repeat([]byte("partial upload "), 1000)
	key := "attachment/upload"
	if err := store.WriteAt(context.Background(), key, 0, bytes.NewReader(data), int64(len(data))); err != nil {
		t.Fatal(err)
	}
	slow := slowStore{Store: store, release: make(chan struct{})}
	svc := &Service{store: slow, uploads: newUploadStates(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}

	state, ok := svc.uploads.tryAcquire("upload")
	if !ok {
		t.Fatal("could not take the lock")
	}
	impatient, giveUp := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer giveUp()
	if err := svc.ensureUploadHash(impatient, state, key, int64(len(data))); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("the first request: %v, want its deadline", err)
	}
	svc.uploads.release(state)

	close(slow.release)
	state, ok = svc.uploads.tryAcquire("upload")
	if !ok {
		t.Fatal("the lock was not given back")
	}
	if state.rebuild == nil {
		t.Fatal("the rebuild did not outlive its request")
	}
	if err := svc.ensureUploadHash(context.Background(), state, key, int64(len(data))); err != nil {
		t.Fatal(err)
	}
	want := sha256.Sum256(data)
	if state.hashed != int64(len(data)) || !bytes.Equal(state.hasher.Sum(nil), want[:]) {
		t.Error("the rebuilt hash does not describe the blob")
	}

	// A hash that has run ahead of the blob (a failed write) is read back.
	_, _ = state.hasher.Write([]byte("never reached the disk"))
	state.hashed += 22
	if err := svc.ensureUploadHash(context.Background(), state, key, int64(len(data))); err != nil {
		t.Fatal(err)
	}
	if state.hashed != int64(len(data)) || !bytes.Equal(state.hasher.Sum(nil), want[:]) {
		t.Error("a hash ahead of the blob was kept")
	}
}

// An entry dropped while a request waits for its lock is not the lock
// that request ends up holding.
func TestUploadStatesDropWakesWaiters(t *testing.T) {
	states := newUploadStates()
	held, _ := states.tryAcquire("upload")
	waited := make(chan *uploadState)
	go func() {
		state, _ := states.acquire(context.Background(), "upload")
		waited <- state
	}()
	time.Sleep(20 * time.Millisecond)
	states.drop("upload", held)
	fresh := <-waited
	if fresh == held || fresh.gone {
		t.Error("a waiter was handed the dropped entry")
	}
	if _, free := states.tryAcquire("upload"); free {
		t.Error("the fresh entry's lock is not held")
	}
	states.release(fresh)
	states.prune(time.Now().Add(time.Hour))
	if len(states.byID) != 0 {
		t.Errorf("prune left %d entries", len(states.byID))
	}
}

// prune forgets only what nobody has locked for a while and nobody
// holds now.
func TestUploadStatesPrune(t *testing.T) {
	states := newUploadStates()
	for _, id := range []string{"idle", "held", "recent"} {
		state, _ := states.tryAcquire(id)
		states.release(state)
	}
	long := time.Now().Add(-2 * time.Hour)
	states.byID["idle"].touched = long
	held, _ := states.tryAcquire("held")
	states.byID["held"].touched = long

	states.prune(time.Now().Add(-time.Hour))
	if states.byID["idle"] != nil {
		t.Error("an idle entry was kept")
	}
	if states.byID["held"] != held || held.gone {
		t.Error("a held entry was pruned")
	}
	if states.byID["recent"] == nil {
		t.Error("a recently locked entry was pruned")
	}
	states.release(held)
}
