package app_test

import "testing"

// A person's signed-in use of the app is their last activity: the admin
// list and their profile carry it. A bot's token use is not, so a bot
// shows none.
func TestE2ELastActive(t *testing.T) {
	server := newHarness(t)
	casey := server.person("casey") // the admin
	ada := server.person("ada")
	adaID := server.userID(ada)
	spaceID, channelID := server.space(casey, "Home")
	botID := server.bot(casey, "uptime")
	server.addBot(casey, botID, spaceID)
	server.send(server.botToken(casey, botID, spaceID, "messages.post"), channelID, "up").expect(t, "ok")

	seen := map[string]bool{}
	for _, row := range server.rpc(casey, "stoop.instance.v1.InstanceService/ListUsers", map[string]any{}).expect(t, "ok").list("users") {
		user := row.(map[string]any)
		seen[user["id"].(string)] = user["lastActiveAt"] != nil
	}
	if !seen[adaID] {
		t.Error("the admin list shows no last activity for ada")
	}
	if seen[botID] {
		t.Error("the admin list shows last activity for a bot")
	}

	profile := "stoop.auth.v1.AuthService/GetUserProfile"
	if server.rpc(casey, profile, map[string]any{"userId": adaID}).expect(t, "ok").str("profile.lastActiveAt") == "" {
		t.Error("ada's profile shows no last activity")
	}
	if got := server.rpc(casey, profile, map[string]any{"userId": botID}).expect(t, "ok").str("profile.lastActiveAt"); got != "" {
		t.Errorf("the bot's profile shows last activity %q", got)
	}
}
