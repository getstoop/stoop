package chat

import (
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// The Bot role holds exactly what an admin holds, whatever the space's
// invite setting: never the owner-only actions.
func TestBotRoleHoldsWhatAnAdminHolds(t *testing.T) {
	bot, admin := actor{role: RoleBot, member: true}, actor{role: RoleAdmin, member: true}
	for action := range minRole {
		for _, membersCanInvite := range []bool{false, true} {
			if got, want := allowed(bot, action, membersCanInvite), allowed(admin, action, membersCanInvite); got != want {
				t.Errorf("%s (members can invite %v): bot %v, admin %v", action, membersCanInvite, got, want)
			}
		}
	}
	for _, action := range []authctx.Action{authctx.SpaceTransfer, authctx.SpaceDelete} {
		if allowed(bot, action, true) {
			t.Errorf("the Bot role holds %s", action)
		}
	}
	if !RoleBot.atLeast(RoleAdmin) || RoleBot.atLeast(RoleOwner) {
		t.Error("Bot should hold as an admin and below the owner")
	}
	if RoleBot.standing() != RoleMember.standing() {
		t.Error("Bot should stand where a member stands")
	}
}

// Who may act on whom: rows act, columns are acted on.
func TestCanActOn(t *testing.T) {
	member, admin, owner := actor{role: RoleMember, member: true}, actor{role: RoleAdmin, member: true}, actor{role: RoleOwner, member: true}
	bot := actor{role: RoleBot, member: true}
	serverAdmin, outsideAdmin := memberActor(RoleMember, true), actor{role: RoleAdmin, instanceAdmin: true}
	targets := []Role{RoleMember, RoleBot, RoleAdmin, RoleOwner}
	cases := []struct {
		name  string
		actor actor
		want  [4]bool
	}{
		{"member", member, [4]bool{false, false, false, false}},
		{"bot", bot, [4]bool{true, false, false, false}},
		{"admin", admin, [4]bool{true, true, false, false}},
		{"owner", owner, [4]bool{true, true, true, false}},
		{"server admin who joined", serverAdmin, [4]bool{true, true, true, false}},
		{"server admin outside", outsideAdmin, [4]bool{true, true, true, false}},
	}
	for _, tc := range cases {
		for index, target := range targets {
			if got := canActOn(tc.actor, target, false); got != tc.want[index] {
				t.Errorf("%s on %s: canActOn = %v, want %v", tc.name, target, got, tc.want[index])
			}
		}
	}
	// A server admin who joined as a member holds admin in the space: a
	// bot leaves them alone, and nothing changes for anyone else.
	for _, tc := range []struct {
		name  string
		actor actor
		want  bool
	}{
		{"member", member, false},
		{"bot", bot, false},
		{"admin", admin, true},
		{"owner", owner, true},
		{"server admin who joined", serverAdmin, true},
		{"server admin outside", outsideAdmin, true},
	} {
		if got := canActOn(tc.actor, RoleMember, true); got != tc.want {
			t.Errorf("%s on a server admin with a member row: canActOn = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestGrantableRole(t *testing.T) {
	member, admin, owner := actor{role: RoleMember, member: true}, actor{role: RoleAdmin, member: true}, actor{role: RoleOwner, member: true}
	bot := actor{role: RoleBot, member: true}
	cases := []struct {
		name      string
		actor     actor
		requested Role
		want      connect.Code
	}{
		{"admin makes an admin", admin, RoleAdmin, 0},
		{"admin makes a member", admin, RoleMember, 0},
		{"member makes an admin", member, RoleAdmin, connect.CodePermissionDenied},
		{"owner gives ownership", owner, RoleOwner, connect.CodeInvalidArgument},
		{"owner gives the Bot role", owner, RoleBot, connect.CodeInvalidArgument},
		{"admin gives the Bot role", admin, RoleBot, connect.CodeInvalidArgument},
		{"bot makes an admin", bot, RoleAdmin, connect.CodePermissionDenied},
		{"bot makes a member", bot, RoleMember, connect.CodePermissionDenied},
		{"an unknown role", owner, Role("janitor"), connect.CodeInvalidArgument},
	}
	for _, tc := range cases {
		err := grantableRole(tc.actor, tc.requested)
		if tc.want == 0 && err != nil || tc.want != 0 && connect.CodeOf(err) != tc.want {
			t.Errorf("%s: %v, want code %v", tc.name, err, tc.want)
		}
	}
}

// A stale admin invite confers admin only while its creator is a person
// who still holds it.
func TestCapRole(t *testing.T) {
	cases := []struct {
		name    string
		creator actor
		granted Role
		want    Role
	}{
		{"admin's admin invite", actor{role: RoleAdmin, member: true}, RoleAdmin, RoleAdmin},
		{"owner's admin invite", actor{role: RoleOwner, member: true}, RoleAdmin, RoleAdmin},
		{"former admin's admin invite", actor{role: RoleMember, member: true}, RoleAdmin, RoleMember},
		{"departed creator's admin invite", actor{}, RoleAdmin, RoleMember},
		{"bot's admin invite", actor{role: RoleBot, member: true}, RoleAdmin, RoleMember},
		{"a Bot invite", actor{role: RoleOwner, member: true}, RoleBot, RoleMember},
		{"an owner invite", actor{role: RoleOwner, member: true}, RoleOwner, RoleMember},
	}
	for _, tc := range cases {
		if got := capRole(tc.creator, tc.granted); got != tc.want {
			t.Errorf("%s: capRole = %s, want %s", tc.name, got, tc.want)
		}
	}
}

func TestRoleProtoMapping(t *testing.T) {
	for _, role := range []Role{RoleMember, RoleAdmin, RoleOwner, RoleBot} {
		wire := toProtoRole(role)
		if wire == chatv1.SpaceRole_SPACE_ROLE_UNSPECIFIED {
			t.Errorf("%s maps to UNSPECIFIED", role)
		}
		if back := roleFromProto(wire); back != role {
			t.Errorf("%s round-trips to %s", role, back)
		}
	}
}

// A bot posts in an announcement channel by its credential: the Bot
// role holds what an admin holds, so the grant is what decides.
func TestMayPostWithTheBotRole(t *testing.T) {
	if !mayPost(actor{role: RoleBot, member: true}, true, true, postPolicyAdmins) {
		t.Error("a bot whose credential carries the grant should post in an announcement channel")
	}
	if mayPost(actor{role: RoleBot, member: true}, true, false, postPolicyAdmins) {
		t.Error("a bot without the grant should not post in an announcement channel")
	}
	if mayPost(actor{role: RoleMember, member: true}, false, false, postPolicyAdmins) {
		t.Error("a member should not post in an announcement channel")
	}
}
