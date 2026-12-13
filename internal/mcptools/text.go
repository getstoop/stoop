package mcptools

import (
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/timestamppb"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	"github.com/getstoop/stoop/internal/accesswire"
)

// textResult is a successful call whose answer is text.
func textResult(text string) *mcp.CallToolResult {
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: text}}}
}

// lines joins the non-empty lines with newlines.
func lines(parts ...string) string {
	kept := make([]string, 0, len(parts))
	for _, part := range parts {
		if part != "" {
			kept = append(kept, part)
		}
	}
	return strings.Join(kept, "\n")
}

// countLine opens a list: "No spaces.", "1 space.", "3 spaces."
func countLine(count int, singular, plural string) string {
	switch count {
	case 0:
		return "No " + plural + "."
	case 1:
		return "1 " + singular + "."
	}
	return strconv.Itoa(count) + " " + plural + "."
}

// item is one entry of a list: "- name · id: X · fact · fact". Empty
// facts are left out. Every part is one line with no separator dot of its
// own, so a name can't pose as another fact.
func item(name, id string, facts ...string) string {
	parts := []string{"- " + undotted(name), "id: " + undotted(id)}
	for _, fact := range facts {
		if fact != "" {
			parts = append(parts, undotted(fact))
		}
	}
	return strings.Join(parts, " · ")
}

// separatorLike are the dots that could read as item's separator.
var separatorLike = strings.NewReplacer(
	"\u00b7", "-", "\u0387", "-", "\u2022", "-", "\u2219", "-",
	"\u22c5", "-", "\u30fb", "-", "\uff65", "-",
)

// undotted is text on one line with item's separator dot replaced.
func undotted(text string) string {
	return separatorLike.Replace(oneLine(text))
}

// detail is free text under an item, indented and on one line; empty when
// there is none.
func detail(text string) string {
	text = oneLine(text)
	if text == "" {
		return ""
	}
	return "  " + text
}

// field is "label: value" on one line, or empty when value is.
func field(label, value string) string {
	value = oneLine(value)
	if value == "" {
		return ""
	}
	return oneLine(label) + ": " + value
}

// flag is word when on is true, else empty.
func flag(on bool, word string) string {
	if !on {
		return ""
	}
	return word
}

// countField is "label: n", or empty for zero.
func countField(label string, count int32) string {
	if count == 0 {
		return ""
	}
	return label + ": " + strconv.Itoa(int(count))
}

// oneLine puts text on one line: every line break (U+2028 and U+2029
// included), other control character and run of space becomes one space.
func oneLine(text string) string {
	text = strings.Map(func(char rune) rune {
		if unicode.IsControl(char) {
			return ' '
		}
		return char
	}, text)
	return strings.Join(strings.Fields(text), " ")
}

// formatTime is RFC 3339 in UTC, or empty for an unset time.
func formatTime(stamp *timestamppb.Timestamp) string {
	if stamp == nil {
		return ""
	}
	return stamp.AsTime().UTC().Format(time.RFC3339)
}

// permissionList names permissions as the app does ("messages.read"),
// comma-separated. A value this build doesn't know keeps its enum name.
func permissionList(permissions []accessv1.Permission) string {
	names := make([]string, 0, len(permissions))
	for _, permission := range permissions {
		if actions, ok := accesswire.FromProto([]accessv1.Permission{permission}); ok {
			names = append(names, string(actions[0]))
		} else {
			names = append(names, permission.String())
		}
	}
	return strings.Join(names, ", ")
}
