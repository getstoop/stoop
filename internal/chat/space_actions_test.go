package chat

import (
	"testing"

	"github.com/getstoop/stoop/internal/authctx"
)

// The role table and authctx's space actions are one list: a bot token
// carries what authctx calls a space action, and chat must answer for
// each of them. The actions only an owner holds are the ones a bot
// token may never carry.
func TestRoleTableIsTheSpaceActions(t *testing.T) {
	for _, action := range authctx.AllActions() {
		role, inTable := minRole[action]
		if inTable != action.OnSpace() {
			t.Errorf("%s: in the role table %v, a space action %v", action, inTable, action.OnSpace())
		}
		if inTable && (role == RoleOwner) == action.GrantableTo(authctx.CredentialBotToken) {
			t.Errorf("%s: owner only %v, but a bot token may carry it %v", action, role == RoleOwner, action.GrantableTo(authctx.CredentialBotToken))
		}
	}
}
