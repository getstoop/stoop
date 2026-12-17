package mcptools

import (
	"context"
	"testing"

	"connectrpc.com/connect"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

type spacesChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	spaces []*chatv1.Space
}

func (fake spacesChat) ListSpaces(context.Context, *connect.Request[chatv1.ListSpacesRequest]) (*connect.Response[chatv1.ListSpacesResponse], error) {
	return connect.NewResponse(&chatv1.ListSpacesResponse{Spaces: fake.spaces}), nil
}

func TestListSpaces(t *testing.T) {
	tools := startHarness(t, fakes{Auth: personAuth, Chat: spacesChat{spaces: []*chatv1.Space{
		{
			Id:          "s1",
			Name:        "The Stoop",
			MyRole:      chatv1.SpaceRole_SPACE_ROLE_OWNER,
			HasUnread:   true,
			AlertCount:  2,
			Description: "Where the\nneighbours talk.",
			MyPermissions: []accessv1.Permission{
				accessv1.Permission_PERMISSION_MESSAGES_READ,
				accessv1.Permission_PERMISSION_MESSAGES_POST,
			},
		},
		{Id: "s2", Name: "Basement Arcade", MyRole: chatv1.SpaceRole_SPACE_ROLE_MEMBER, Muted: true},
	}}}, Options{})

	wantText(t, tools.call(t, "list_spaces", nil), `2 spaces.
- The Stoop · id: s1 · role: owner · unread · mentions and replies: 2
  Where the neighbours talk.
  may: messages.read, messages.post
- Basement Arcade · id: s2 · role: member · muted`)
}

func TestListSpacesEmpty(t *testing.T) {
	tools := startHarness(t, fakes{Auth: personAuth, Chat: spacesChat{}}, Options{})
	wantText(t, tools.call(t, "list_spaces", nil), "No spaces.")
}

// personAuth and botAuth answer GetMe as a person and as a bot.
var (
	personAuth = meAuth{me: &authv1.GetMeResponse{User: &authv1.User{Id: "u1", Kind: accessv1.IdentityKind_IDENTITY_KIND_PERSON}}}
	botAuth    = meAuth{me: &authv1.GetMeResponse{User: &authv1.User{Id: "b1", Kind: accessv1.IdentityKind_IDENTITY_KIND_BOT}}}
)

// A bot reads nothing, so its markers never move: the list leaves out the
// unread state and the count that would only ever say everything.
func TestListSpacesForABot(t *testing.T) {
	tools := startHarness(t, fakes{Auth: botAuth, Chat: spacesChat{spaces: []*chatv1.Space{
		{Id: "s1", Name: "The Stoop", MyRole: chatv1.SpaceRole_SPACE_ROLE_BOT, HasUnread: true, AlertCount: 2},
	}}}, Options{})
	wantText(t, tools.call(t, "list_spaces", nil), `1 space.
- The Stoop · id: s1 · role: bot`)
}
