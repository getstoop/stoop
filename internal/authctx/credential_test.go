package authctx

import (
	"context"
	"testing"
)

func TestSessionCoversEverything(t *testing.T) {
	session := Credential{Kind: CredentialSession}
	for a := range descriptions {
		if !session.Covers(a) {
			t.Errorf("session should cover %s", a)
		}
	}
	if !session.Reaches("", "") || !session.Reaches("s", "c") {
		t.Error("an unbounded credential reaches everything")
	}
}

func TestGrantCoversOnlyItsList(t *testing.T) {
	token := Credential{Kind: CredentialPersonalToken, Grants: []Action{MessagesRead, AccountSecurity}}
	if !token.Covers(MessagesRead) {
		t.Error("token should cover its grant")
	}
	if token.Covers(ChannelsManage) {
		t.Error("token covers an action it wasn't granted")
	}
	if token.Covers(AccountSecurity) {
		t.Error("account.security must never be covered by a grant")
	}
	if token.Covers(Action("bogus")) {
		t.Error("unknown action covered")
	}
	if (Credential{Grants: []Action{}}).Covers(MessagesRead) {
		t.Error("an empty grant covers nothing")
	}
	if (Credential{Kind: CredentialPersonalToken, Grants: []Action{VoiceJoin}}).Covers(VoiceJoin) {
		t.Error("a personal token covers voice.join")
	}
	if !(Credential{Kind: CredentialBotToken, Grants: []Action{VoiceJoin}}).Covers(VoiceJoin) {
		t.Error("a bot token should cover voice.join")
	}
}

func TestBotTokenCarriesOnlyTheSpacesActions(t *testing.T) {
	for _, action := range AllActions() {
		want := action.OnSpace() && action != SpaceTransfer && action != SpaceDelete &&
			action != InvitesCreate && action != InvitesManage
		if got := action.GrantableTo(CredentialBotToken); got != want {
			t.Errorf("a bot token may carry %s: %v, want %v", action, got, want)
		}
	}
	for _, action := range AllActions() {
		want := action.GrantableTo(CredentialBotToken) && action != MessagesReport
		if got := action.GrantableTo(CredentialIncomingHook); got != want {
			t.Errorf("a hook may carry %s: %v, want %v", action, got, want)
		}
	}
	if !ActivityRead.GrantableTo(CredentialPersonalToken) || !SpaceDelete.GrantableTo(CredentialPersonalToken) {
		t.Error("the bot credentials' rule reached a personal token")
	}
}

// The two actions asked of bots alone: both on a bot token, the
// announcement one on a hook, neither on a personal token, which acts
// as its person and is never asked for them.
func TestBotOnlyActions(t *testing.T) {
	cases := []struct {
		action                   Action
		botToken, hook, personal bool
	}{
		{MessagesPostAnnouncements, true, true, false},
		{MessagesReport, true, false, false},
	}
	for _, tc := range cases {
		if !tc.action.OnSpace() {
			t.Errorf("%s is not a space action", tc.action)
		}
		if got := tc.action.GrantableTo(CredentialBotToken); got != tc.botToken {
			t.Errorf("a bot token may carry %s: %v, want %v", tc.action, got, tc.botToken)
		}
		if got := tc.action.GrantableTo(CredentialIncomingHook); got != tc.hook {
			t.Errorf("a hook may carry %s: %v, want %v", tc.action, got, tc.hook)
		}
		if got := tc.action.GrantableTo(CredentialPersonalToken); got != tc.personal {
			t.Errorf("a personal token may carry %s: %v, want %v", tc.action, got, tc.personal)
		}
		if !(Credential{Kind: CredentialSession}).Covers(tc.action) {
			t.Errorf("a session should cover %s", tc.action)
		}
	}
}

func TestBounds(t *testing.T) {
	token := Credential{Kind: CredentialBotToken, Grants: []Action{MessagesRead}, Spaces: []string{"homelab"}, Channels: []string{"alerts"}}
	cases := []struct {
		space, channel string
		want           bool
	}{
		{"homelab", "", true},
		{"homelab", "general", true},
		{"bookclub", "alerts", true},
		{"bookclub", "", false},
		{"", "dm", false},
		{"", "", false},
	}
	for _, tc := range cases {
		if got := token.Reaches(tc.space, tc.channel); got != tc.want {
			t.Errorf("Reaches(%q, %q) = %v, want %v", tc.space, tc.channel, got, tc.want)
		}
	}
	// Every bound row gone: bounded still, so it reaches nothing.
	orphan := Credential{Kind: CredentialBotToken, Grants: []Action{MessagesRead}}
	if orphan.Reaches("homelab", "general") {
		t.Error("a bounded credential with no bounds left must reach nothing")
	}
}

func TestRoleHolds(t *testing.T) {
	if !RoleHolds(RoleMember, DMsPost) || !RoleHolds(RoleMember, AccountSecurity) {
		t.Error("everyone holds their own-account actions")
	}
	if RoleHolds(RoleMember, InstanceUsersManage) {
		t.Error("members don't hold instance actions")
	}
	if !RoleHolds(RoleAdmin, InstanceUsersManage) {
		t.Error("admins hold instance actions")
	}
	if RoleHolds(RoleAdmin, ChannelsManage) {
		t.Error("space actions are chat's to answer")
	}
}

func TestContextGates(t *testing.T) {
	with := func(c Credential) context.Context {
		return WithIdentity(context.Background(), Identity{UserID: "u", Role: RoleAdmin, Credential: c})
	}
	narrow := with(Credential{Grants: []Action{InstanceRead}})
	if !Allows(narrow, InstanceRead) {
		t.Error("admin with a covering token should be allowed")
	}
	if Allows(narrow, InstanceUsersManage) {
		t.Error("admin role alone must not pass an uncovered action")
	}
	if Allows(context.Background(), InstanceRead) {
		t.Error("no identity allows nothing")
	}

	bounded := with(Credential{Kind: CredentialBotToken, Grants: []Action{InstanceRead, ChannelsManage}, Spaces: []string{"homelab"}})
	if Allows(bounded, InstanceRead) {
		t.Error("a bounded credential never reaches the instance")
	}
	if !CoversSpace(bounded, ChannelsManage, "homelab") || CoversSpace(bounded, ChannelsManage, "bookclub") {
		t.Error("CoversSpace must follow the bounds")
	}
	if err := Refusal(bounded, ChannelsManage); err != ErrOutOfBounds {
		t.Errorf("refusal for a covered action should blame the bounds, got %v", err)
	}
	if err := Refusal(bounded, SpaceDelete); err == ErrOutOfBounds {
		t.Error("refusal for an uncovered action should blame the grant")
	}
}

func TestBoundedCredentialOnlyUsesSpaceActions(t *testing.T) {
	token := Credential{Kind: CredentialBotToken, Grants: []Action{MessagesRead, DMsRead, InstanceRead}, Spaces: []string{"s"}}
	if !(Rule{AnyOf: []Action{MessagesRead, DMsRead}}).CoveredBy(token) {
		t.Error("a space action in the rule should pass")
	}
	if (Rule{AnyOf: []Action{DMsRead}}).CoveredBy(token) || (Rule{AnyOf: []Action{InstanceRead}}).CoveredBy(token) {
		t.Error("a bounded credential used a DM or instance action")
	}
	unbounded := Credential{Kind: CredentialPersonalToken, Grants: []Action{DMsRead}}
	if !(Rule{AnyOf: []Action{DMsRead}}).CoveredBy(unbounded) {
		t.Error("an unbounded credential should use its DM grant")
	}
	for a := range descriptions {
		if a.OnSpace() && (RoleHolds(RoleAdmin, a) || ownActions[a]) {
			t.Errorf("%s is both a space action and an instance or own-account one", a)
		}
	}
}

func TestRuleCoveredBy(t *testing.T) {
	token := Credential{Grants: []Action{DMsPost}}
	if !(Rule{}).CoveredBy(token) {
		t.Error("an empty rule admits any caller")
	}
	if !(Rule{AnyOf: []Action{MessagesPost, DMsPost}}).CoveredBy(token) {
		t.Error("one covered action is enough")
	}
	if (Rule{AnyOf: []Action{MessagesPost}}).CoveredBy(token) {
		t.Error("rule passed with nothing covered")
	}
}
