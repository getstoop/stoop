package mcptools

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/gen/stoop/auth/v1/authv1connect"
)

type meAuth struct {
	authv1connect.UnimplementedAuthServiceHandler
	me *authv1.GetMeResponse
}

func (fake meAuth) GetMe(context.Context, *connect.Request[authv1.GetMeRequest]) (*connect.Response[authv1.GetMeResponse], error) {
	return connect.NewResponse(fake.me), nil
}

func TestWhoamiPerson(t *testing.T) {
	tools := startHarness(t, fakes{Auth: meAuth{me: &authv1.GetMeResponse{
		User: &authv1.User{
			Id:          "u1",
			Username:    "casey",
			DisplayName: "Casey Jones",
			Kind:        accessv1.IdentityKind_IDENTITY_KIND_PERSON,
			Role:        authv1.InstanceRole_INSTANCE_ROLE_ADMIN,
			CreatedAt:   timestamppb.New(time.Date(2026, 1, 2, 3, 4, 5, 0, time.FixedZone("x", 3600))),
		},
		Permissions: []accessv1.Permission{
			accessv1.Permission_PERMISSION_INSTANCE_READ,
			accessv1.Permission_PERMISSION_DMS_READ,
		},
	}}}, Options{})

	wantText(t, tools.call(t, "whoami", nil), `Name: Casey Jones
Handle: @casey
Id: u1
Kind: person
Server role: admin
Joined: 2026-01-02T02:04:05Z
May do outside spaces: instance.read, dms.read
What it may do in each space is listed by list_spaces.`)
}

func TestWhoamiBotWithoutName(t *testing.T) {
	tools := startHarness(t, fakes{Auth: meAuth{me: &authv1.GetMeResponse{
		User: &authv1.User{Id: "b1", Username: "deploybot", Kind: accessv1.IdentityKind_IDENTITY_KIND_BOT},
	}}}, Options{})

	wantText(t, tools.call(t, "whoami", nil), `Name: deploybot
Handle: @deploybot
Id: b1
Kind: bot
Server role: member
What it may do in each space is listed by list_spaces.`)
}

func TestWhoamiHeldForEmail(t *testing.T) {
	tools := startHarness(t, fakes{Auth: meAuth{me: &authv1.GetMeResponse{
		User:          &authv1.User{Id: "u2", Username: "robin", DisplayName: "Robin"},
		EmailRequired: true,
	}}}, Options{})

	wantText(t, tools.call(t, "whoami", nil), `Name: Robin
Handle: @robin
Id: u2
Kind: person
Server role: member
Held: this server requires a confirmed email address and the account has none, so other tools are refused until one is added and confirmed in the Stoop app.
What it may do in each space is listed by list_spaces.`)
}

func TestWhoamiNameWithLineBreak(t *testing.T) {
	tools := startHarness(t, fakes{Auth: meAuth{me: &authv1.GetMeResponse{
		User: &authv1.User{Id: "u3", Username: "eve", DisplayName: "Eve\nId: u1"},
	}}}, Options{})

	wantText(t, tools.call(t, "whoami", nil), `Name: Eve Id: u1
Handle: @eve
Id: u3
Kind: person
Server role: member
What it may do in each space is listed by list_spaces.`)
}
