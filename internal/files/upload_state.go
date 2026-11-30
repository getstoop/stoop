package files

import (
	"context"
	"crypto/sha256"
	"fmt"
	"hash"
	"io"
	"sync"
	"time"
)

// What the server process remembers about an unfinished chunked upload:
// a lock and the running hash. See docs/architecture/files.md → Chunked
// uploads. Everything else is in the row and the partial blob.

// uploadState is one unfinished upload's entry. Whoever holds lock owns
// every other field.
type uploadState struct {
	// lock holds one token while a request or the reap job works on the
	// upload.
	lock chan struct{}
	// gone: the entry left the map while a waiter still held a pointer
	// to it; the waiter starts again with a fresh entry.
	gone bool
	// touched is when the lock was last taken; guarded by uploadStates.mu.
	touched time.Time
	// hasher has consumed the blob's first hashed bytes; nil until the
	// first part, and after a restart.
	hasher hash.Hash
	hashed int64
	// rebuild is a hash being read back from the blob. It outlives the
	// request that began it, and the next one waits for it.
	rebuild *hashRebuild
}

// hashRebuild is one read of a partial blob into a fresh hash. hasher,
// hashed and err are set before done closes.
type hashRebuild struct {
	done   chan struct{}
	hasher hash.Hash
	hashed int64
	err    error
}

type uploadStates struct {
	mu   sync.Mutex
	byID map[string]*uploadState
}

func newUploadStates() *uploadStates {
	return &uploadStates{byID: map[string]*uploadState{}}
}

func (states *uploadStates) entry(id string) *uploadState {
	states.mu.Lock()
	defer states.mu.Unlock()
	state := states.byID[id]
	if state == nil {
		state = &uploadState{lock: make(chan struct{}, 1)}
		states.byID[id] = state
	}
	state.touched = time.Now()
	return state
}

// tryAcquire takes the upload's lock if nobody holds it.
func (states *uploadStates) tryAcquire(id string) (*uploadState, bool) {
	for {
		state := states.entry(id)
		select {
		case state.lock <- struct{}{}:
		default:
			return nil, false
		}
		if !state.gone {
			return state, true
		}
		<-state.lock
	}
}

// acquire waits for the upload's lock, no longer than ctx allows.
func (states *uploadStates) acquire(ctx context.Context, id string) (*uploadState, error) {
	for {
		state := states.entry(id)
		select {
		case state.lock <- struct{}{}:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		if !state.gone {
			return state, nil
		}
		<-state.lock
	}
}

func (states *uploadStates) release(state *uploadState) { <-state.lock }

// drop forgets the upload and gives its lock back; the caller holds it.
func (states *uploadStates) drop(id string, state *uploadState) {
	states.mu.Lock()
	if states.byID[id] == state {
		delete(states.byID, id)
	}
	states.mu.Unlock()
	state.gone = true
	<-state.lock
}

// prune forgets the entries nobody has locked since before. Losing one
// costs a hash rebuild at most, so it needs no word from the database:
// it is what bounds the map when another process removed the upload.
func (states *uploadStates) prune(before time.Time) {
	states.mu.Lock()
	defer states.mu.Unlock()
	for id, state := range states.byID {
		if state.touched.After(before) {
			continue
		}
		select {
		case state.lock <- struct{}{}:
			delete(states.byID, id)
			state.gone = true
			<-state.lock
		default:
		}
	}
}

// ensureUploadHash leaves state.hasher describing exactly the blob's
// first received bytes, reading them back when it does not: after a
// restart, or a part whose write failed. The read is not tied to ctx: if
// the caller gives up, it carries on and the next request waits for it.
// The caller holds the upload's lock.
func (s *Service) ensureUploadHash(ctx context.Context, state *uploadState, key string, received int64) error {
	for {
		if state.rebuild == nil {
			if state.hasher != nil && state.hashed == received {
				return nil
			}
			if received == 0 {
				state.hasher, state.hashed = sha256.New(), 0
				return nil
			}
			state.rebuild = s.rebuildUploadHash(context.WithoutCancel(ctx), key, received)
		}
		run := state.rebuild
		select {
		case <-run.done:
		case <-ctx.Done():
			return ctx.Err()
		}
		state.rebuild = nil
		if run.err != nil {
			return run.err
		}
		state.hasher, state.hashed = run.hasher, run.hashed
	}
}

// rebuildUploadHash starts hashing the blob's first received bytes.
func (s *Service) rebuildUploadHash(ctx context.Context, key string, received int64) *hashRebuild {
	run := &hashRebuild{done: make(chan struct{}), hasher: sha256.New()}
	go func() {
		defer close(run.done)
		reader, _, err := s.store.OpenRange(ctx, key, 0, received)
		if err != nil {
			run.err = fmt.Errorf("open a partial upload to hash it: %w", err)
			return
		}
		defer reader.Close() //nolint:errcheck // read-only handle
		run.hashed, err = io.Copy(run.hasher, reader)
		if err == nil && run.hashed != received {
			err = io.ErrUnexpectedEOF
		}
		if err != nil {
			run.err = fmt.Errorf("hash a partial upload: %w", err)
		}
	}()
	return run
}
