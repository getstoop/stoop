package zone

import (
	"strings"
	"testing"
)

func TestLoad(t *testing.T) {
	for _, name := range []string{"Europe/Lisbon", "America/New_York", "UTC"} {
		if _, ok := Load(name); !ok {
			t.Errorf("Load(%q) refused", name)
		}
	}
	for _, name := range []string{"", "Local", "Mars/Olympus", "../etc/passwd", strings.Repeat("A", 65)} {
		if _, ok := Load(name); ok {
			t.Errorf("Load(%q) accepted", name)
		}
	}
}
