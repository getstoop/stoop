// Package text holds the string shaping shared by modules: one line of
// user text, a cut to a rune budget, and a size in bytes.
package text

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

// OneLine collapses every run of whitespace, newlines included, to a
// single space.
func OneLine(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

// Truncate returns s when it has at most limit runes; otherwise the first
// limit-1 runes, trailing spaces and newlines trimmed, ending in an
// ellipsis. limit is at least 1.
func Truncate(s string, limit int) string {
	if utf8.RuneCountInString(s) <= limit {
		return s
	}
	runes := []rune(s)
	return strings.TrimRight(string(runes[:limit-1]), " \n") + "…"
}

// FormatBytes renders a size for people in decimal units, the ones disk
// and the storage quota are counted in: "1.2 GB", "350 MB", "12 kB".
func FormatBytes(size int64) string {
	const thousand = 1000
	switch {
	case size >= thousand*thousand*thousand:
		return fmt.Sprintf("%.1f GB", float64(size)/(thousand*thousand*thousand))
	case size >= thousand*thousand:
		return fmt.Sprintf("%.0f MB", float64(size)/(thousand*thousand))
	case size >= thousand:
		return fmt.Sprintf("%.0f kB", float64(size)/thousand)
	default:
		return fmt.Sprintf("%d B", size)
	}
}
