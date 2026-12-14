package chat

import (
	"testing"

	"github.com/getstoop/stoop/internal/authctx"
)

// The role table and authctx's space actions are one list: a bot token
// carries what authctx calls a space action, and chat must answer for
// each of them. Of those, a bot token never carries the ones only an
// owner holds, nor invites, which the role table still gives people.
func TestRoleTableIsTheSpaceActions(t *testing.T) {
	for _, action := range authctx.AllActions() {
		role, inTable := minRole[action]
		if inTable != action.OnSpace() {
			t.Errorf("%s: in the role table %v, a space action %v", action, inTable, action.OnSpace())
		}
		invite := action == authctx.InvitesCreate || action == authctx.InvitesManage
		withheld := role == RoleOwner || invite
		if inTable && withheld == action.GrantableTo(authctx.CredentialBotToken) {
			t.Errorf("%s: withheld from bots %v, but a bot token may carry it %v", action, withheld, action.GrantableTo(authctx.CredentialBotToken))
		}
	}
}
