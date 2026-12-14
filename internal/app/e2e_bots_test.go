package app_test

import (
	"net/http"
	"testing"
)

// A bot's reach is the spaces an instance admin has put it in, and only
// the admin changes that. Every check here drives the real interceptor,
// the real handlers and the real database over HTTP.
func TestE2EBotReachIsItsMembership(t *testing.T) {
	h := newHarness(t)
	casey := h.person("casey") // the admin
	stoop, general := h.space(casey, "The Stoop")
	foobar, foobarGeneral := h.space(casey, "Foobar")
	bot := h.bot(casey, "uptime")
	h.addBot(casey, bot, stoop)
	tok := h.botToken(casey, bot, stoop, "space.read", "messages.read", "messages.post", "voice.join")

	// Inside its space: yes. Outside: no, on every path.
	h.send(tok, general, "inside").expect(t, "ok")
	h.send(tok, foobarGeneral, "outside").expect(t, "permission_denied", "not a member")
	h.list(tok, foobarGeneral).expect(t, "permission_denied")
	h.rpc(tok, "stoop.chat.v1.ChatService/SearchMessages", map[string]any{"spaceId": foobar, "query": "x"}).expect(t, "permission_denied")
	h.rpc(tok, "stoop.chat.v1.ChatService/ListChannels", map[string]any{"spaceId": foobar}).expect(t, "permission_denied")
	if got := h.spaceNames(tok); len(got) != 1 || got[0] != "The Stoop" {
		t.Errorf("ListSpaces = %v", got)
	}

	// It can't widen itself: its token reaches one space and carries only
	// that space's actions.
	h.rpc(tok, "stoop.chat.v1.ChatService/JoinSpace", map[string]any{"code": h.invite(casey, foobar)}).expect(t, "permission_denied")
	h.rpc(tok, "stoop.chat.v1.ChatService/JoinSpace", map[string]any{"spaceId": foobar}).expect(t, "permission_denied")
	h.rpc(tok, "stoop.chat.v1.ChatService/CreateSpace", map[string]any{"name": "Bot's own"}).expect(t, "permission_denied", "isn't allowed to create spaces")
	h.rpc(tok, "stoop.chat.v1.ChatService/LeaveSpace", map[string]any{"spaceId": stoop}).expect(t, "permission_denied")
	h.rpc(tok, "stoop.chat.v1.ChatService/OpenDirectMessage", map[string]any{"userIds": []string{h.userID(casey)}}).expect(t, "permission_denied", "direct messages")
	h.rpc(tok, "stoop.chat.v1.ChatService/CreateInvite", map[string]any{"spaceId": stoop}).expect(t, "permission_denied")
	h.rpc(casey, "stoop.chat.v1.ChatService/AddMember", map[string]any{"spaceId": foobar, "userId": bot}).expect(t, "failed_precondition", "Server admin")

	// A hook never widens it either; inside its space a hook posts.
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/CreateIncoming", map[string]any{
		"channelId": foobarGeneral, "name": "out", "botUserId": bot,
	}).expect(t, "failed_precondition", "isn't in this space")
	hookID, url := h.hook(casey, bot, general, "alerts")
	h.post(url, "text/plain", "via hook").expectStatus(t, http.StatusOK)

	// Removing it from the space revokes the token and cuts the hook off
	// at once; the hook reads as off, and can't be turned on until the
	// bot is back.
	h.removeBot(casey, bot, stoop)
	h.send(tok, general, "after removal").expect(t, "unauthenticated")
	h.list(tok, general).expect(t, "unauthenticated")
	h.post(url, "text/plain", "hook after removal").expectStatus(t, http.StatusNotFound)
	hooks := h.rpc(casey, "stoop.integrations.v1.IntegrationService/ListWebhooks", map[string]any{"spaceId": stoop}).expect(t, "ok")
	if in := hooks.list("incoming"); len(in) != 1 || in[0].(map[string]any)["enabled"] == true || in[0].(map[string]any)["disabledReason"] != "the bot was removed from this space" {
		t.Errorf("hook after removal = %v", in)
	}
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/UpdateIncoming", map[string]any{"id": hookID, "enabled": true}).expect(t, "failed_precondition", "isn't in this space")
	h.rpc(casey, "stoop.auth.v1.AuthService/GetMe", map[string]any{}).expect(t, "ok")

	// Back in: the old token stays revoked and a new one is minted; the
	// hook waits for an admin.
	h.addBot(casey, bot, stoop)
	h.send(tok, general, "back").expect(t, "unauthenticated")
	tok = h.botToken(casey, bot, stoop, "messages.post")
	h.send(tok, general, "back").expect(t, "ok")
	h.post(url, "text/plain", "still off").expectStatus(t, http.StatusNotFound)
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/UpdateIncoming", map[string]any{"id": hookID, "enabled": true}).expect(t, "ok")
	h.post(url, "text/plain", "on again").expectStatus(t, http.StatusOK)

	// Deactivation kills everything it holds.
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/DeactivateBot", map[string]any{"id": bot}).expect(t, "ok")
	h.send(tok, general, "x").expect(t, "unauthenticated")
	h.post(url, "text/plain", "x").expectStatus(t, http.StatusNotFound)
}

// The instance role is a person's, and what a bot's credentials may be
// granted follows from that.
func TestE2EBotIsNeverAnAdmin(t *testing.T) {
	h := newHarness(t)
	casey := h.person("casey")
	bot := h.bot(casey, "opsbot")

	h.rpc(casey, "stoop.instance.v1.InstanceService/SetUserRole", map[string]any{"userId": bot, "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "failed_precondition", "can't be a server admin")
	h.rpc(casey, "stoop.instance.v1.InstanceService/ResetUserPassword", map[string]any{"userId": bot}).expect(t, "failed_precondition", "no password")
	h.rpc(casey, "stoop.instance.v1.InstanceService/SetUsernameFrozen", map[string]any{"userId": bot, "frozen": true}).expect(t, "failed_precondition")
	h.rpc("", "stoop.auth.v1.AuthService/Login", map[string]any{"username": "opsbot", "password": ""}).expect(t, "unauthenticated")

	// Its token can't be given the instance action, and without it the
	// token can't use one. Nor can it repaint the bot: that is the
	// admin's, from Integrations.
	porch, _ := h.space(casey, "Porch")
	h.addBot(casey, bot, porch)
	h.mintBotToken(casey, bot, porch, "instance.read", "space.read").expect(t, "invalid_argument", "view this server's administration")
	h.mintBotToken(casey, bot, porch, "profile.manage", "space.read").expect(t, "invalid_argument", "change your profile")
	tok := h.botToken(casey, bot, porch, "space.read")
	h.rpc(tok, "stoop.instance.v1.InstanceService/ListUsers", map[string]any{}).expect(t, "permission_denied")
	h.rpc(tok, "stoop.auth.v1.AuthService/UpdateProfile", map[string]any{"displayName": "Sneaky"}).expect(t, "permission_denied")
	// Nor anything else that belongs to a person's own account: the gate
	// refuses each before its handler runs.
	for _, procedure := range []string{
		"SetDoNotDisturb", "ReportTimeZone", "AcceptTerms", "RequestEmailChange",
		"ResendEmailConfirmation", "DeleteAccount",
	} {
		if got := h.rpc(tok, "stoop.auth.v1.AuthService/"+procedure, map[string]any{}); got.code() != "permission_denied" {
			t.Errorf("%s with a bot token: %s", procedure, got.raw)
		}
	}
	// Nor what changes where a person is or whom they reach, which no bot
	// credential carries: even a token with every action a bot may hold in
	// its space is refused at the gate.
	wide := h.botToken(casey, bot, porch, "space.read", "messages.read", "messages.post",
		"messages.post_announcements", "messages.report", "messages.notify_entire_channel",
		"messages.moderate", "channels.manage", "members.manage", "space.manage")
	for _, procedure := range []string{
		"stoop.chat.v1.ChatService/CreateSpace", "stoop.chat.v1.ChatService/LeaveSpace",
		"stoop.chat.v1.ChatService/ReportUser", "stoop.chat.v1.ChatService/OpenDirectMessage",
		"stoop.files.v1.FileService/UploadAvatar", "stoop.instance.v1.InstanceService/ListUsers",
	} {
		if got := h.rpc(wide, procedure, map[string]any{}); got.code() != "permission_denied" {
			t.Errorf("%s with a bot token: %s", procedure, got.raw)
		}
	}
	// JoinSpace admits any caller; a bot's token reaches only its own space.
	h.rpc(wide, "stoop.chat.v1.ChatService/JoinSpace", map[string]any{"code": h.invite(casey, porch)}).expect(t, "permission_denied", "this token isn't allowed here")
}
