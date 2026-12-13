package mcptools

import (
	"context"
	"strconv"
	"strings"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

// memberCap is the most members one answer lists.
const memberCap = 25

type findMemberInput struct {
	SpaceID string `json:"space_id" jsonschema:"The space's id, as list_spaces gives it."`
	Query   string `json:"query,omitempty" jsonschema:"Part of a display name or handle, any case; leave it out to list members from the owner down."`
}

func registerMembers(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "find_member",
		Description: "Finds members of one Stoop space by display name or handle, with each one's user id, handle, " +
			"person or bot, role, and the token to put in a message to mention them " +
			"(it notifies only someone who can read the channel it is posted in). " +
			"Lists at most 25; with no query, lists members from the owner down.",
		Annotations: readOnly("Find a member"),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input findMemberInput) (*mcp.CallToolResult, any, error) {
		if input.SpaceID == "" {
			return toolError("space_id is required: take it from list_spaces."), nil, nil
		}
		resp, err := clients.Chat.ListMembers(ctx, connect.NewRequest(&chatv1.ListMembersRequest{SpaceId: input.SpaceID}))
		if err != nil {
			return apiError(err), nil, nil
		}
		return textResult(formatMembers(resp.Msg.GetMembers(), input.Query)), nil, nil
	})
}

func formatMembers(members []*chatv1.Member, query string) string {
	query = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(query), "@"))
	matched := members
	if query != "" {
		matched = nil
		needle := strings.ToLower(query)
		for _, member := range members {
			if memberMatches(member, needle) {
				matched = append(matched, member)
			}
		}
	}

	out := []string{memberCountLine(len(matched), len(members), query)}
	shown := matched
	if len(shown) > memberCap {
		shown = shown[:memberCap]
	}
	for _, member := range shown {
		out = append(out, item(displayName(member.GetDisplayName(), member.GetUsername()), member.GetUserId(),
			field("handle", "@"+member.GetUsername()),
			kindName(member.GetKind()),
			field("role", spaceRoleName(member.GetRole())),
			flag(member.GetInstanceAdmin(), "server admin"),
			field("mention", mentionToken(member)),
		))
	}
	if more := len(matched) - len(shown); more > 0 {
		hint := "give a query to narrow the list."
		if query != "" {
			hint = "narrow the query."
		}
		out = append(out, strconv.Itoa(more)+" more not shown: "+hint)
	}
	return lines(out...)
}

// memberMatches takes needle in lower case.
func memberMatches(member *chatv1.Member, needle string) bool {
	return strings.Contains(strings.ToLower(member.GetDisplayName()), needle) ||
		strings.Contains(strings.ToLower(member.GetUsername()), needle)
}

// memberCountLine is "40 members." with no query, else how many of them
// matched it.
func memberCountLine(matched, total int, query string) string {
	if query == "" {
		return countLine(total, "member", "members")
	}
	of := " (of " + strconv.Itoa(total) + ")."
	switch matched {
	case 0:
		return "No members match \"" + query + "\"" + of
	case 1:
		return "1 member matches \"" + query + "\"" + of
	}
	return strconv.Itoa(matched) + " members match \"" + query + "\"" + of
}

// mentionToken is what a message's content holds to mention the member;
// see docs/architecture/integrations.md → Mentions.
func mentionToken(member *chatv1.Member) string {
	return "<@u:" + member.GetUserId() + ":" + member.GetUsername() + ">"
}
