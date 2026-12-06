package app_test

import (
	"strings"
	"testing"
)

const (
	adminsList    = "stoop.instance.v1.InstanceService/ListInstanceAdmins"
	adminsSetRole = "stoop.instance.v1.InstanceService/SetUserRole"
	adminsOpenDM  = "stoop.chat.v1.ChatService/OpenDirectMessage"
)

// The people who run the server are listed for anyone signed in: active
// admins, the owner first, then by display name, and nothing of them the
// admin page alone shows.
func TestE2EListInstanceAdmins(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	zed := site.person("zed")
	bea := site.person("bea")
	gone := site.person("gone")
	ada := site.person("ada")
	site.bot(casey, "helper_bot")
	for _, token := range []string{zed, bea, gone} {
		site.rpc(casey, adminsSetRole, map[string]any{"userId": site.userID(token), "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")
	}
	// Ordered by the name people see, whatever the case, not the handle.
	site.rpc(zed, "stoop.auth.v1.AuthService/UpdateProfile", map[string]any{"displayName": "alma"}).expect(t, "ok")
	site.rpc(bea, "stoop.auth.v1.AuthService/UpdateProfile", map[string]any{"displayName": "Bea"}).expect(t, "ok")
	site.rpc(casey, "stoop.instance.v1.InstanceService/SetUserActive", map[string]any{"userId": site.userID(gone), "active": false}).expect(t, "ok")

	site.rpc("", adminsList, map[string]any{}).expect(t, "unauthenticated")

	for _, token := range []string{ada, casey} {
		listed := site.rpc(token, adminsList, map[string]any{}).expect(t, "ok")
		admins := listed.list("admins")
		if len(admins) != 3 {
			t.Fatalf("%d admins listed, want 3: %s", len(admins), listed.raw)
		}
		for index, want := range []struct {
			token, username, displayName string
			owner                        bool
		}{
			{casey, "casey", "casey", true},
			{zed, "zed", "alma", false},
			{bea, "bea", "Bea", false},
		} {
			row, _ := admins[index].(map[string]any)
			owner, _ := row["owner"].(bool)
			if row["userId"] != site.userID(want.token) || row["username"] != want.username ||
				row["displayName"] != want.displayName || owner != want.owner {
				t.Errorf("row %d = %v, want %s (%s), owner %v", index, row, want.username, want.displayName, want.owner)
			}
			for key := range row {
				switch key {
				case "userId", "username", "displayName", "avatarFileId", "owner":
				default:
					t.Errorf("row %d carries %q", index, key)
				}
			}
		}
		if strings.Contains(strings.ToLower(listed.raw), "email") {
			t.Errorf("the list carries an email: %s", listed.raw)
		}
	}
}

// A member reaches any admin by direct message with no space between
// them; anybody else still needs one.
func TestE2EMemberMessagesAnAdmin(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	ada := site.person("ada")
	bea := site.person("bea")
	caseyID, beaID := site.userID(casey), site.userID(bea)
	const stranger = "you can only message people you share a space with"

	site.rpc(ada, adminsOpenDM, map[string]any{"userIds": []string{beaID}}).expect(t, "permission_denied", stranger)
	site.rpc(ada, adminsOpenDM, map[string]any{"userIds": []string{caseyID, beaID}}).expect(t, "permission_denied", stranger)
	dm := site.rpc(ada, adminsOpenDM, map[string]any{"userIds": []string{caseyID}}).expect(t, "ok")
	site.send(ada, dm.str("directMessage.channel.id"), "could you let me into a space?").expect(t, "ok")

	// The rule follows the role: bea is reachable once she is an admin.
	site.rpc(casey, adminsSetRole, map[string]any{"userId": beaID, "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")
	site.rpc(ada, adminsOpenDM, map[string]any{"userIds": []string{beaID}}).expect(t, "ok")
	site.rpc(casey, adminsSetRole, map[string]any{"userId": beaID, "role": "INSTANCE_ROLE_MEMBER"}).expect(t, "ok")
	site.rpc(ada, adminsOpenDM, map[string]any{"userIds": []string{caseyID, beaID}}).expect(t, "permission_denied", stranger)
}
