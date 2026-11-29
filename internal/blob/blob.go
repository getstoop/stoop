// Package blob is the storage abstraction behind file uploads: a Store puts,
// appends to, opens, stats, and deletes opaque blobs by key. It is the only package
// that touches storage; everything else goes through the interface. The filesystem implementation
// is the only one; an object-storage backend would be a second Store
// behind this port, and is not built until someone needs it (STOOP-221).
package blob

import (
	"context"
	"errors"
	"io"
	"regexp"
	"time"
)

var (
	// ErrNotFound is returned by Open, Stat, and Delete when no blob has
	// the key. Callers compare with errors.Is.
	ErrNotFound = errors.New("blob: not found")
	// ErrInvalidKey is returned for keys that don't match the {kind}/{id}
	// shape. Keys are minted by the server, never derived from client
	// input, so this only ever signals a programming error.
	ErrInvalidKey = errors.New("blob: invalid key")
	// ErrSizeMismatch is returned by Put when the reader yields a different
	// number of bytes than the declared size.
	ErrSizeMismatch = errors.New("blob: size mismatch")
	// ErrOffset is returned by WriteAt when offset is not the blob's
	// current size. Nothing was written.
	ErrOffset = errors.New("blob: offset is not the blob's size")
)

// Stat describes a stored blob. ContentType is only populated by stores
// that persist it; the fs store does not (the files table is the record
// of truth for it), so callers must not rely on it for serving.
type Stat struct {
	Size        int64
	ContentType string
	ModTime     time.Time
}

// Store is the storage port. Keys are "{kind}/{id}" where both segments
// are [A-Za-z0-9_-] — never a client filename — so no implementation can
// be talked into path traversal.
type Store interface {
	// Put stores the reader's bytes under key, replacing any existing
	// blob. size is the exact byte count expected from r; a mismatch is
	// an error and nothing is left behind. Writes are atomic: a
	// concurrent Open sees either the old blob or the complete new one.
	Put(ctx context.Context, key string, r io.Reader, size int64, contentType string) error
	// WriteAt appends to a blob that is still being built, in place under
	// its final key. It is only for blobs nothing serves yet: unlike Put
	// it is not atomic, so a reader would see the blob half written.
	//
	// offset must be the blob's current size. A missing blob has size 0
	// and is created by a write at offset 0. Any other offset is
	// ErrOffset and nothing is written.
	//
	// It reads at most size bytes from r. If r ends or fails before
	// that, the bytes that did arrive stay in the blob and an error is
	// returned (ErrSizeMismatch when r simply ended early); the caller
	// learns how far it got from Stat and carries on from there. The
	// blob is synced before WriteAt returns, on success and on a short
	// write, so the size Stat reports survives a crash.
	//
	// The caller lets one WriteAt run per key at a time.
	WriteAt(ctx context.Context, key string, offset int64, r io.Reader, size int64) error
	// Open returns the blob's bytes and its Stat. The caller closes it.
	Open(ctx context.Context, key string) (io.ReadCloser, Stat, error)
	// OpenRange is Open for a window of the blob: length bytes starting at
	// offset, or everything from offset when length is negative. Stat
	// still describes the whole blob. A window past the end is the
	// caller's mistake (it has the size from Stat or its own record);
	// stores may return a short read rather than an error. Backs HTTP
	// Range requests, which <video> seeking and iOS playback depend on.
	OpenRange(ctx context.Context, key string, offset, length int64) (io.ReadCloser, Stat, error)
	// Stat describes the blob without opening it.
	Stat(ctx context.Context, key string) (Stat, error)
	// Walk calls fn for every stored blob. Used by the files sweep to find
	// blobs no row points at; a store may also use the pass to drop its
	// own abandoned temporaries. fn returning an error stops the walk.
	Walk(ctx context.Context, fn func(key string, st Stat) error) error
	// Delete removes the blob. Deleting a missing key is ErrNotFound.
	Delete(ctx context.Context, key string) error
}

// keyRE is the whole key grammar: exactly two safe segments. No dots, so
// "." and ".." can't appear; no slashes inside a segment.
var keyRE = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}/[A-Za-z0-9_-]{1,128}$`)

// ValidKey reports whether key has the {kind}/{id} shape stores accept.
func ValidKey(key string) bool { return keyRE.MatchString(key) }
