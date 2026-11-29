package text

import (
	"strings"
	"testing"
)

func TestOneLine(t *testing.T) {
	cases := map[string]string{
		"plain":                "plain",
		"  two  words ":        "two words",
		"line\nbreak\r\n\ttab": "line break tab",
		"":                     "",
	}
	for in, want := range cases {
		if got := OneLine(in); got != want {
			t.Errorf("OneLine(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestTruncate(t *testing.T) {
	const limit = 10
	long := strings.Repeat("é", limit+5)
	got := Truncate(long, limit)
	if n := len([]rune(got)); n != limit || !strings.HasSuffix(got, "…") {
		t.Errorf("truncated to %d runes, got %q", n, got)
	}
	if short := "fits"; Truncate(short, limit) != short {
		t.Error("short text changed")
	}
	exact := strings.Repeat("x", limit)
	if Truncate(exact, limit) != exact {
		t.Error("exact fit changed")
	}
	if got := Truncate("word     tail", 7); got != "word…" {
		t.Errorf("trailing space kept: %q", got)
	}
}

// Sizes read in the largest unit that fits, so a quota of gigabytes is
// not a count of megabytes.
func TestFormatBytes(t *testing.T) {
	for size, want := range map[int64]string{
		512:           "512 B",
		12_000:        "12 kB",
		350_000_000:   "350 MB",
		999_999_999:   "1000 MB",
		1_000_000_000: "1.0 GB",
		1_500_000_000: "1.5 GB",
		5 << 30:       "5.4 GB",
	} {
		if got := FormatBytes(size); got != want {
			t.Errorf("FormatBytes(%d) = %q, want %q", size, got, want)
		}
	}
}
