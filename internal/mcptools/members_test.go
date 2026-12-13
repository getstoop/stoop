package mcptools

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"connectrpc.com/connect"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

type membersChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	spaceID string
	members []*chatv1.Member
}

func (fake membersChat) ListMembers(_ context.Context, req *connect.Request[chatv1.ListMembersRequest]) (*connect.Response[chatv1.ListMembersResponse], error) {
	if req.Msg.GetSpaceId() != fake.spaceID {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("space not found"))
	}
	return connect.NewResponse(&chatv1.ListMembersResponse{Members: fake.members}), nil
}

var someMembers = []*chatv1.Member{
	{UserId: "u1", Username: "casey", DisplayName: "Casey Jones", Role: chatv1.SpaceRole_SPACE_ROLE_OWNER, Kind: accessv1.IdentityKind_IDENTITY_KIND_PERSON},
	{UserId: "u2", Username: "ada", DisplayName: "Ada Lovelace", Role: chatv1.SpaceRole_SPACE_ROLE_ADMIN, InstanceAdmin: true},
	{UserId: "u3", Username: "builds", DisplayName: "Build Bot", Role: chatv1.SpaceRole_SPACE_ROLE_MEMBER, Kind: accessv1.IdentityKind_IDENTITY_KIND_BOT},
	{UserId: "u4", Username: "bea", Role: chatv1.SpaceRole_SPACE_ROLE_MEMBER},
}

func TestFindMemberWithoutQuery(t *testing.T) {
	tools := startHarness(t, fakes{Chat: membersChat{spaceID: "s1", members: someMembers}}, Options{})
	wantText(t, tools.call(t, "find_member", map[string]any{"space_id": "s1"}), `4 members.
- Casey Jones · id: u1 · handle: @casey · person · role: owner · mention: <@u:u1:casey>
- Ada Lovelace · id: u2 · handle: @ada · person · role: admin · server admin · mention: <@u:u2:ada>
- Build Bot · id: u3 · handle: @builds · bot · role: member · mention: <@u:u3:builds>
- bea · id: u4 · handle: @bea · person · role: member · mention: <@u:u4:bea>`)
}

// The query matches display name or handle, any case, with or without @.
func TestFindMemberQuery(t *testing.T) {
	tools := startHarness(t, fakes{Chat: membersChat{spaceID: "s1", members: someMembers}}, Options{})
	wantText(t, tools.call(t, "find_member", map[string]any{"space_id": "s1", "query": " @BU "}), `1 member matches "BU" (of 4).
- Build Bot · id: u3 · handle: @builds · bot · role: member · mention: <@u:u3:builds>`)
	wantText(t, tools.call(t, "find_member", map[string]any{"space_id": "s1", "query": "@ bu"}), `1 member matches "bu" (of 4).
- Build Bot · id: u3 · handle: @builds · bot · role: member · mention: <@u:u3:builds>`)
	wantText(t, tools.call(t, "find_member", map[string]any{"space_id": "s1", "query": "lovelace"}), `1 member matches "lovelace" (of 4).
- Ada Lovelace · id: u2 · handle: @ada · person · role: admin · server admin · mention: <@u:u2:ada>`)
	wantText(t, tools.call(t, "find_member", map[string]any{"space_id": "s1", "query": "zed"}), `No members match "zed" (of 4).`)
}

func TestFindMemberCaps(t *testing.T) {
	var many []*chatv1.Member
	for i := range 30 {
		many = append(many, &chatv1.Member{UserId: fmt.Sprintf("u%d", i), Username: fmt.Sprintf("user%d", i), Role: chatv1.SpaceRole_SPACE_ROLE_MEMBER})
	}
	tools := startHarness(t, fakes{Chat: membersChat{spaceID: "s1", members: many}}, Options{})

	got := tools.call(t, "find_member", map[string]any{"space_id": "s1"})
	text := strings.Split(got.Text, "\n")
	if got.IsError || len(text) != 1+memberCap+1 || text[0] != "30 members." || text[len(text)-1] != "5 more not shown: give a query to narrow the list." {
		t.Errorf("got %+v", got)
	}

	got = tools.call(t, "find_member", map[string]any{"space_id": "s1", "query": "user"})
	text = strings.Split(got.Text, "\n")
	if got.IsError || len(text) != 1+memberCap+1 || text[0] != `30 members match "user" (of 30).` || text[len(text)-1] != "5 more not shown: narrow the query." {
		t.Errorf("got %+v", got)
	}
}

func TestFindMemberUnknownSpace(t *testing.T) {
	tools := startHarness(t, fakes{Chat: membersChat{spaceID: "s1"}}, Options{})
	got := tools.call(t, "find_member", map[string]any{"space_id": "nope"})
	want := "Not found: space not found. Ids come from the list tools."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}

func TestFindMemberNeedsSpaceID(t *testing.T) {
	tools := startHarness(t, fakes{Chat: membersChat{spaceID: "s1"}}, Options{})
	got := tools.call(t, "find_member", map[string]any{"space_id": ""})
	if !got.IsError || got.Text != "space_id is required: take it from list_spaces." {
		t.Errorf("got %+v", got)
	}
}
