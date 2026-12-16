package webui

import (
	"testing"
	"testing/fstest"
)

func TestBuildID(t *testing.T) {
	if got := buildID(fstest.MapFS{"build-id.txt": {Data: []byte("abc123\n")}}); got != "abc123" {
		t.Errorf("buildID = %q, want abc123", got)
	}
	// A binary built without the web app (lint, cross-compile) has none.
	if got := buildID(fstest.MapFS{".gitkeep": {}}); got != "" {
		t.Errorf("buildID without the file = %q, want empty", got)
	}
}
