package mcptools

import (
	"slices"
	"sync"
	"testing"

	"google.golang.org/protobuf/proto"
)

var writeToolNames = []string{
	"send_message", "add_reaction", "open_direct_message", "edit_message", "delete_message",
	"create_poll", "create_reminder", "create_event", "send_file",
}

// writeToolIdempotent is whether each write tool may be called twice to
// no further effect.
var writeToolIdempotent = map[string]bool{
	"send_message":        false,
	"add_reaction":        true,
	"open_direct_message": true,
	"edit_message":        true,
	"delete_message":      true,
	"create_poll":         false,
	"create_reminder":     false,
	"create_event":        false,
	"send_file":           false,
}

// writeToolDestructive are the write tools that overwrite or remove; the
// rest only add.
var writeToolDestructive = map[string]bool{
	"edit_message": true, "delete_message": true,
	"create_poll": false, "create_reminder": false, "create_event": false,
	"send_file": false,
}

func TestWriteToolsWithWrite(t *testing.T) {
	tools := startHarness(t, fakes{}, Options{Write: true, UploadDir: t.TempDir()})
	listed := map[string]bool{}
	for _, tool := range tools.list(t) {
		if !slices.Contains(writeToolNames, tool.Name) {
			continue
		}
		listed[tool.Name] = true
		notes := tool.Annotations
		if notes == nil || notes.ReadOnlyHint {
			t.Errorf("%s is marked read-only", tool.Name)
			continue
		}
		if notes.DestructiveHint == nil || *notes.DestructiveHint != writeToolDestructive[tool.Name] {
			t.Errorf("%s destructive hint is not %v", tool.Name, writeToolDestructive[tool.Name])
		}
		if notes.OpenWorldHint == nil || *notes.OpenWorldHint {
			t.Errorf("%s is not marked closed-world", tool.Name)
		}
		want, known := writeToolIdempotent[tool.Name]
		if !known {
			t.Errorf("%s has no expected idempotent hint", tool.Name)
		} else if notes.IdempotentHint != want {
			t.Errorf("%s idempotent = %v, want %v", tool.Name, notes.IdempotentHint, want)
		}
	}
	for _, name := range writeToolNames {
		if !listed[name] {
			t.Errorf("%s is not registered with Options.Write", name)
		}
	}
}

func TestWriteToolsWithoutWrite(t *testing.T) {
	tools := startHarness(t, fakes{}, Options{})
	for _, tool := range tools.list(t) {
		if slices.Contains(writeToolNames, tool.Name) {
			t.Errorf("%s is registered without Options.Write", tool.Name)
		}
	}
}

// received keeps every request a fake was sent, for a test to check.
type received[T proto.Message] struct {
	mu       sync.Mutex
	requests []T
}

func (log *received[T]) add(request T) {
	log.mu.Lock()
	defer log.mu.Unlock()
	log.requests = append(log.requests, request)
}

// all is every request so far, oldest first.
func (log *received[T]) all() []T {
	log.mu.Lock()
	defer log.mu.Unlock()
	return slices.Clone(log.requests)
}

// only is the one request the fake was sent; anything else fails the test.
func (log *received[T]) only(t *testing.T) T {
	t.Helper()
	got := log.all()
	if len(got) != 1 {
		t.Fatalf("got %d requests, want 1", len(got))
	}
	return got[0]
}
