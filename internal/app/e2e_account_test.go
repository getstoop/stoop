package app_test

import (
	"strings"
	"testing"
)

// A person deletes their own account (STOOP-222): their messages stay
// under their name marked deleted, everything else goes, the spaces they
// owned are handed on, and the username stays held until an admin
// renames the account. Reports by and about them stay, their own notes
// go, and a one-to-one conversation with them becomes read-only.
func TestE2EDeleteAccount(t *testing.T) {
	h := newHarness(t)
	casey := h.person("casey") // the admin
	ada := h.person("ada")
	bea := h.person("bea")
	adaID := h.userID(ada)

	// ada owns two spaces: one where bea is an admin, one where nobody is.
	shared, sharedGeneral := h.ownedSpace(casey, ada, "Shared")
	h.join(bea, h.invite(ada, shared))
	h.rpc(ada, "stoop.chat.v1.ChatService/SetMemberRole", map[string]any{"spaceId": shared, "userId": h.userID(bea), "role": "SPACE_ROLE_ADMIN"}).expect(t, "ok")
	alone, _ := h.ownedSpace(casey, ada, "Alone")
	h.send(ada, sharedGeneral, "I was here").expect(t, "ok")
	// A private channel ada and bea share.
	inner := h.rpc(ada, "stoop.chat.v1.ChatService/CreateChannel", map[string]any{
		"spaceId": shared, "name": "inner", "kind": "CHANNEL_KIND_TEXT", "private": true,
	}).expect(t, "ok").str("channel.id")
	h.rpc(ada, "stoop.chat.v1.ChatService/AddChannelMembers", map[string]any{
		"channelId": inner, "userIds": []string{h.userID(bea)},
	}).expect(t, "ok")

	// A token never deletes an account.
	pat := h.pat(ada, "messages.read")
	h.rpc(pat, "stoop.auth.v1.AuthService/DeleteAccount", map[string]any{}).expect(t, "permission_denied")

	// Conversations: one with bea, a group with bea and casey, and ada's
	// own notes.
	openDM := func(token string, with ...string) string {
		t.Helper()
		return h.rpc(token, chatService+"OpenDirectMessage", map[string]any{"userIds": with}).expect(t, "ok").str("directMessage.channel.id")
	}
	pair := openDM(ada, h.userID(bea))
	fromAda := h.send(ada, pair, "hello bea").expect(t, "ok").str("message.id")
	group := openDM(ada, h.userID(bea), h.userID(casey))
	h.send(ada, group, "hello both").expect(t, "ok")
	notes := openDM(ada)
	h.send(ada, notes, "buy milk").expect(t, "ok")
	// Reports: bea of ada, and ada of bea.
	h.reportUser(bea, adaID).expect(t, "ok")
	h.reportUser(ada, h.userID(bea)).expect(t, "ok")

	// The owner can't go until they hand the server on.
	h.rpc(casey, "stoop.auth.v1.AuthService/DeleteAccount", map[string]any{"password": password}).expect(t, "failed_precondition", "own this server")

	h.rpc(ada, "stoop.auth.v1.AuthService/DeleteAccount", map[string]any{"password": password}).expect(t, "ok")

	// Gone: the session, signing in, and the username for anyone else.
	h.rpc(ada, "stoop.auth.v1.AuthService/GetMe", map[string]any{}).expect(t, "unauthenticated")
	h.rpc("", "stoop.auth.v1.AuthService/Login", map[string]any{"username": "ada", "password": password}).expect(t, "unauthenticated")
	h.rpc("", "stoop.auth.v1.AuthService/Register", map[string]any{"username": "ada", "password": password}).expect(t, "already_exists")

	// Kept: the message, under a name that says the account is deleted.
	m := h.message(bea, sharedGeneral, "I was here")
	author := m["author"].(map[string]any)
	if author["deleted"] != true || author["deactivated"] != nil || author["username"] != "ada" || author["displayName"] != "ada" {
		t.Errorf("author after deletion = %v", author)
	}
	// The private channel records that ada left, by a deleted account.
	var left []map[string]any
	for _, message := range h.messages(bea, inner) {
		if event, _ := message["event"].(map[string]any); event != nil && event["memberLeft"] != nil {
			left = append(left, message)
		}
	}
	if len(left) != 1 {
		t.Fatalf("left rows in the private channel = %v, want one", left)
	}
	if author := left[0]["author"].(map[string]any); author["id"] != adaID || author["deleted"] != true {
		t.Errorf("left row's author after deletion = %v, want ada, deleted", author)
	}
	profile := h.rpc(bea, "stoop.auth.v1.AuthService/GetUserProfile", map[string]any{"userId": adaID}).expect(t, "ok")
	if !strings.Contains(profile.raw, `"deleted":true`) || strings.Contains(profile.raw, `"bio":`) || strings.Contains(profile.raw, `"createdAt":`) ||
		strings.Contains(profile.raw, `"deactivated":`) {
		t.Errorf("profile after deletion = %s", profile.raw)
	}

	// The reports stay in the admins' queue: the case about ada says the
	// account is deleted, and ada's report of bea keeps its reporter.
	cases := h.userReports(casey, false)
	if len(cases) != 2 {
		t.Fatalf("open cases after deletion = %v, want 2", cases)
	}
	for _, report := range cases {
		subject := report["subject"].(map[string]any)
		if subject["id"] == adaID {
			if subject["deleted"] != true || subject["deactivated"] != true {
				t.Errorf("the case about ada = %v, want a deleted subject", subject)
			}
			continue
		}
		filings, _ := report["filings"].([]any)
		if len(filings) != 1 {
			t.Fatalf("filings on bea's case = %v, want ada's", filings)
		}
		if reporter := filings[0].(map[string]any)["reporter"].(map[string]any); reporter["id"] != adaID || reporter["deleted"] != true {
			t.Errorf("reporter on bea's case = %v, want ada, deleted", reporter)
		}
	}

	// The conversation with ada alone can be read and no longer written
	// in; the group goes on.
	if got := h.message(bea, pair, "hello bea"); got["id"] != fromAda {
		t.Errorf("bea no longer reads the conversation with ada: %v", got)
	}
	h.send(bea, pair, "anyone?").expect(t, "failed_precondition", "read-only")
	// A reply in a thread there is a send like any other.
	h.rpc(bea, chatService+"SendMessage", map[string]any{"channelId": pair, "content": "in a thread?", "threadRootId": fromAda}).expect(t, "failed_precondition", "read-only")
	h.rpc(bea, chatService+"ToggleReaction", map[string]any{"messageId": fromAda, "emoji": "👍"}).expect(t, "failed_precondition", "read-only")
	h.send(bea, group, "still here").expect(t, "ok")
	// Nobody opens a conversation with a deleted account, an admin
	// included, who could otherwise reach anyone.
	h.rpc(casey, chatService+"OpenDirectMessage", map[string]any{"userIds": []string{adaID}}).expect(t, "not_found", "user not found")

	// Handed on: the shared space to its admin, the other to the longest-
	// serving instance admin, who is joined to it. ada is in neither.
	if got := h.rpc(bea, "stoop.chat.v1.ChatService/GetSpace", map[string]any{"spaceId": shared}).expect(t, "ok").str("space.ownerId"); got != h.userID(bea) {
		t.Errorf("shared space owner = %s, want bea", got)
	}
	if got := h.rpc(casey, "stoop.chat.v1.ChatService/GetSpace", map[string]any{"spaceId": alone}).expect(t, "ok").str("space.ownerId"); got != h.userID(casey) {
		t.Errorf("lone space owner = %s, want casey", got)
	}
	for _, name := range h.spaceNames(casey) {
		if name == "Alone" {
			goto joined
		}
	}
	t.Error("casey was not joined to the space handed to them")
joined:
	for _, mm := range h.rpc(bea, "stoop.chat.v1.ChatService/ListMembers", map[string]any{"spaceId": shared}).expect(t, "ok").list("members") {
		if mm.(map[string]any)["userId"] == adaID {
			t.Error("ada is still listed as a member")
		}
	}

	// An admin can't bring a deleted account back, and the admin list says why.
	h.rpc(casey, "stoop.instance.v1.InstanceService/SetUserActive", map[string]any{"userId": adaID, "active": true}).expect(t, "failed_precondition", "can't be brought back")
	for _, u := range h.rpc(casey, "stoop.instance.v1.InstanceService/ListUsers", map[string]any{}).expect(t, "ok").list("users") {
		if um := u.(map[string]any); um["id"] == adaID && um["deletedAt"] == nil {
			t.Error("the admin list does not show ada as deleted")
		}
	}

	// An admin releases the name by renaming the deleted account: the
	// display name follows, and the old username can be registered.
	renamed := h.rpc(casey, "stoop.instance.v1.InstanceService/RenameUser", map[string]any{"userId": adaID, "username": "ada_was"}).expect(t, "ok")
	if renamed.str("user.username") != "ada_was" || renamed.str("user.displayName") != "ada_was" {
		t.Errorf("renamed deleted account = %s", renamed.raw)
	}
	author = h.message(bea, sharedGeneral, "I was here")["author"].(map[string]any)
	if author["deleted"] != true || author["username"] != "ada_was" || author["displayName"] != "ada_was" {
		t.Errorf("author after the rename = %v", author)
	}
	h.rpc("", "stoop.auth.v1.AuthService/Register", map[string]any{"username": "ada", "password": password}).expect(t, "ok")
}
