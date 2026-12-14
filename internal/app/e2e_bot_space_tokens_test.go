package app_test

import (
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// A bot token is bound to one space. The bot here is in two, and a token
// for one is refused in the other on every path, though the bot is a
// member of both.
func TestE2EBotTokenWorksOnlyInItsSpace(t *testing.T) {
	site := newHarnessOn(t, dbtest.NewURL(t),
		"STOOP_LIVEKIT_URL", "http://127.0.0.1:7880",
		"STOOP_LIVEKIT_KEY_FILE", filepath.Join(t.TempDir(), "keys.yaml"))
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	yard, yardGeneral := site.space(casey, "Yard")
	voice := func(spaceID string) string {
		return site.rpc(casey, "stoop.chat.v1.ChatService/CreateChannel", map[string]any{
			"spaceId": spaceID, "name": "hangout", "kind": "CHANNEL_KIND_VOICE",
		}).expect(t, "ok").str("channel.id")
	}
	stoopVoice, yardVoice := voice(stoop), voice(yard)
	bot := site.bot(casey, "uptime")
	site.addBot(casey, bot, stoop)
	site.addBot(casey, bot, yard)
	tok := site.botToken(casey, bot, stoop, "space.read", "messages.read", "messages.post", "voice.join")
	site.send(casey, general, "in the stoop").expect(t, "ok")
	site.send(casey, yardGeneral, "in the yard").expect(t, "ok")
	stoopFile := site.upload(casey, general, "stoop.txt", "stoop").expectStatus(t, http.StatusCreated).str("id")
	yardFile := site.upload(casey, yardGeneral, "yard.txt", "yard").expectStatus(t, http.StatusCreated).str("id")
	search := func(spaceID string) reply {
		return site.rpc(tok, "stoop.chat.v1.ChatService/SearchMessages", map[string]any{"spaceId": spaceID, "query": "in"})
	}
	members := func(spaceID string) reply {
		return site.rpc(tok, "stoop.chat.v1.ChatService/ListMembers", map[string]any{"spaceId": spaceID})
	}
	join := func(channelID string) reply {
		return site.rpc(tok, "stoop.voice.v1.VoiceService/JoinVoiceChannel", map[string]any{"channelId": channelID})
	}

	// Its own space: everything it was given.
	site.list(tok, general).expect(t, "ok")
	site.send(tok, general, "inside").expect(t, "ok")
	search(stoop).expect(t, "ok")
	members(stoop).expect(t, "ok")
	site.upload(tok, general, "up.txt", "up").expectStatus(t, http.StatusCreated)
	site.get(tok, "/files/"+stoopFile).expectStatus(t, http.StatusOK)
	join(stoopVoice).expect(t, "ok")

	// The other space the bot is in: nothing.
	site.list(tok, yardGeneral).expect(t, "permission_denied", "isn't allowed here")
	site.send(tok, yardGeneral, "outside").expect(t, "permission_denied", "isn't allowed here")
	search(yard).expect(t, "permission_denied")
	members(yard).expect(t, "permission_denied")
	if status := site.upload(tok, yardGeneral, "up.txt", "up").status; status == http.StatusCreated {
		t.Error("the token uploaded into the other space")
	}
	if status := site.get(tok, "/files/"+yardFile).status; status == http.StatusOK {
		t.Error("the token downloaded a file of the other space")
	}
	join(yardVoice).expect(t, "permission_denied")

	// What it sees of the server is its one space, and no permission
	// outside it.
	if got := site.spaceNames(tok); len(got) != 1 || got[0] != "The Stoop" {
		t.Errorf("ListSpaces = %v", got)
	}
	me := site.rpc(tok, "stoop.auth.v1.AuthService/GetMe", map[string]any{}).expect(t, "ok")
	if me.str("user.id") != bot || len(me.list("permissions")) != 0 {
		t.Errorf("GetMe with a space token = %s", me.raw)
	}
}

// Minting: one space the bot is in, only that space's actions, never the
// owner's, and each refusal says what it refused.
func TestE2EBotTokenMintingRules(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, _ := site.space(casey, "The Stoop")
	yard, _ := site.space(casey, "Yard")
	bot := site.bot(casey, "uptime")
	site.addBot(casey, bot, stoop)

	site.mintBotToken(casey, bot, "", "messages.read").expect(t, "invalid_argument", "choose a space")
	site.mintBotToken(casey, bot, yard, "messages.read").expect(t, "failed_precondition", "isn't a member of that space")
	for action, words := range map[string]string{
		"activity.read":         "read your activity",
		"preferences.manage":    "change your preferences",
		"dms.read":              "read direct messages",
		"instance.read":         "view this server's administration",
		"spaces.create":         "create spaces",
		"space.transfer":        "transfer ownership of this space",
		"space.delete":          "delete this space",
		"invites.create":        "create invites for this space",
		"invites.manage":        "revoke other people's invites",
		"instance.users.manage": "manage accounts on this server",
	} {
		site.mintBotToken(casey, bot, stoop, "messages.read", action).expect(t, "invalid_argument", "a bot token can't be allowed to "+words)
	}

	// Several tokens for one space; revoking one leaves the other, and
	// the list says each one's space.
	first := site.mintBotToken(casey, bot, stoop, "messages.read").expect(t, "ok")
	second := site.botToken(casey, bot, stoop, "messages.read")
	if first.str("token.spaceId") != stoop {
		t.Errorf("minted token = %s", first.raw)
	}
	listed := site.rpc(casey, "stoop.integrations.v1.IntegrationService/ListBots", map[string]any{}).expect(t, "ok")
	tokens := listed.list("bots")[0].(map[string]any)["tokens"].([]any)
	if len(tokens) != 2 || tokens[0].(map[string]any)["spaceId"] != stoop || tokens[1].(map[string]any)["spaceId"] != stoop {
		t.Errorf("listed tokens = %v", tokens)
	}
	site.rpc(casey, "stoop.integrations.v1.IntegrationService/RevokeBotToken", map[string]any{"tokenId": first.str("token.id")}).expect(t, "ok")
	site.list(first.str("secret"), site.channelOf(casey, stoop)).expect(t, "unauthenticated")
	site.list(second, site.channelOf(casey, stoop)).expect(t, "ok")
}

// A bot with no credential left stays active: revoking its last token and
// deleting its last webhook each leave it idle, and it takes a new token.
func TestE2EBotWithNoCredentialStaysActive(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	bot := site.bot(casey, "uptime")
	site.addBot(casey, bot, stoop)
	active := func(when string) {
		t.Helper()
		for _, listed := range site.rpc(casey, "stoop.integrations.v1.IntegrationService/ListBots", map[string]any{}).expect(t, "ok").list("bots") {
			object := listed.(map[string]any)
			if object["id"] == bot && object["deactivatedAt"] != nil {
				t.Errorf("%s: the bot was deactivated", when)
			}
		}
	}

	token := site.mintBotToken(casey, bot, stoop, "messages.read").expect(t, "ok").str("token.id")
	site.rpc(casey, "stoop.integrations.v1.IntegrationService/RevokeBotToken", map[string]any{"tokenId": token}).expect(t, "ok")
	active("after revoking its last token")

	hookID, _ := site.hook(casey, bot, general, "alerts")
	site.rpc(casey, "stoop.integrations.v1.IntegrationService/DeleteWebhook", map[string]any{"id": hookID}).expect(t, "ok")
	active("after deleting its last webhook")

	site.send(site.botToken(casey, bot, stoop, "messages.post"), general, "still here").expect(t, "ok")
}

// Its tokens for a space end with its membership there, however that
// ends: removed from Integrations, kicked or banned by the space. Its
// tokens for another space are untouched.
func TestE2EBotTokensEndWithItsMembership(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	yard, yardGeneral := site.space(casey, "Yard")
	bot := site.bot(casey, "uptime")
	site.addBot(casey, bot, yard)
	yardToken := site.botToken(casey, bot, yard, "messages.read")

	for _, removal := range []struct {
		name   string
		remove func()
	}{
		{"removed", func() { site.removeBot(casey, bot, stoop) }},
		{"kicked", func() {
			site.rpc(casey, "stoop.chat.v1.ChatService/KickMember", map[string]any{"spaceId": stoop, "userId": bot}).expect(t, "ok")
		}},
		{"banned", func() {
			site.rpc(casey, "stoop.chat.v1.ChatService/BanMember", map[string]any{"spaceId": stoop, "userId": bot}).expect(t, "ok")
		}},
	} {
		site.addBot(casey, bot, stoop)
		first, second := site.botToken(casey, bot, stoop, "messages.read"), site.botToken(casey, bot, stoop, "messages.read")
		site.list(first, general).expect(t, "ok")
		removal.remove()
		site.list(first, general).expect(t, "unauthenticated")
		site.list(second, general).expect(t, "unauthenticated")
		if got := site.list(yardToken, yardGeneral); got.code() != "ok" {
			t.Errorf("%s: the other space's token stopped: %s", removal.name, got.raw)
		}
		if removal.name == "banned" {
			site.rpc(casey, "stoop.chat.v1.ChatService/UnbanMember", map[string]any{"spaceId": stoop, "userId": bot}).expect(t, "ok")
		}
	}
}

// Deleting a space cascades a token's bound away: the token is refused at
// once, and the hook sweep revokes it.
func TestE2EBotTokenOfADeletedSpace(t *testing.T) {
	databaseURL := dbtest.NewURL(t)
	site := newHarnessOn(t, databaseURL)
	casey := site.person("casey")
	stoop, _ := site.space(casey, "The Stoop")
	yard, yardGeneral := site.space(casey, "Yard")
	bot := site.bot(casey, "uptime")
	site.addBot(casey, bot, stoop)
	site.addBot(casey, bot, yard)
	doomed := site.botToken(casey, bot, yard, "space.read", "messages.read")
	site.botToken(casey, bot, stoop, "messages.read")

	site.rpc(casey, "stoop.chat.v1.ChatService/DeleteSpace", map[string]any{"spaceId": yard}).expect(t, "ok")
	// Its bound went with the space: it names no space, so it
	// authenticates nothing.
	site.rpc(doomed, "stoop.chat.v1.ChatService/ListSpaces", map[string]any{}).expect(t, "unauthenticated")
	site.rpc(doomed, "stoop.chat.v1.ChatService/ListMembers", map[string]any{"spaceId": stoop}).expect(t, "unauthenticated")

	// A restart with a short interval brings the sweep forward, which a
	// fresh schedule holds back for two minutes.
	site = newHarnessOn(t, databaseURL, "STOOP_FILE_SWEEP_INTERVAL", "300ms")
	until := time.Now().Add(15 * time.Second)
	for {
		listed := site.rpc(casey, "stoop.integrations.v1.IntegrationService/ListBots", map[string]any{}).expect(t, "ok")
		tokens, _ := listed.list("bots")[0].(map[string]any)["tokens"].([]any)
		if len(tokens) == 1 && tokens[0].(map[string]any)["spaceId"] == stoop {
			break
		}
		if time.Now().After(until) {
			t.Fatalf("the sweep left the tokens as %v", tokens)
		}
		time.Sleep(100 * time.Millisecond)
	}
	site.list(doomed, yardGeneral).expect(t, "unauthenticated")
}

// channelOf is the id of a space's first channel as the caller lists it.
func (h *harness) channelOf(token, spaceID string) string {
	h.t.Helper()
	channels := h.rpc(token, "stoop.chat.v1.ChatService/ListChannels", map[string]any{"spaceId": spaceID}).expect(h.t, "ok").list("channels")
	return channels[0].(map[string]any)["id"].(string)
}

// A space token sees nothing of the server outside its space among the
// calls open to any caller: a profile only of a member of its space (or
// its own), anyone else answered as an unknown account, and no list of
// the server's admins. A person's calls, and a personal token's, are as
// before.
func TestE2EBotTokenSeesOnlyItsSpacesPeople(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, _ := site.space(casey, "The Stoop")
	yard, _ := site.space(casey, "Yard")
	ada, bea, dee := site.person("ada"), site.person("bea"), site.person("dee")
	site.join(ada, site.invite(casey, stoop))
	site.join(bea, site.invite(casey, yard))
	bot := site.bot(casey, "uptime")
	site.addBot(casey, bot, stoop)
	site.addBot(casey, bot, yard)
	token := site.botToken(casey, bot, stoop, "space.read")
	profile := func(caller, userID string) reply {
		return site.rpc(caller, "stoop.auth.v1.AuthService/GetUserProfile", map[string]any{"userId": userID})
	}

	for name, userID := range map[string]string{"a member of its space": site.userID(ada), "the owner": site.userID(casey), "itself": bot} {
		if got := profile(token, userID); got.code() != "ok" {
			t.Errorf("%s: %s", name, got.raw)
		}
	}
	unknown := profile(token, uuid.NewString()).expect(t, "not_found")
	for name, userID := range map[string]string{"a member of the bot's other space": site.userID(bea), "someone in no space of the bot's": site.userID(dee)} {
		if got := profile(token, userID).expect(t, "not_found"); got.message() != unknown.message() {
			t.Errorf("%s answers %q, an unknown account %q", name, got.message(), unknown.message())
		}
	}
	const admins = "stoop.instance.v1.InstanceService/ListInstanceAdmins"
	site.rpc(token, admins, map[string]any{}).expect(t, "permission_denied", "a bot can't list the server's admins")

	// People are unchanged, with a session or a personal token.
	script := site.pat(ada, "messages.read")
	for _, caller := range []string{ada, script} {
		profile(caller, site.userID(dee)).expect(t, "ok")
		site.rpc(caller, admins, map[string]any{}).expect(t, "ok")
	}
}

// With the Bot role holding what an admin holds, the credential alone
// limits a bot in its space. A token that only reads and posts is refused
// every admin-level call in its own space; one carrying everything a bot
// token may carry makes each of them there, and none in another space
// the bot is also in.
func TestE2EBotTokenAloneLimitsItsBot(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	ada, bea := site.person("ada"), site.person("bea")
	bot := site.bot(casey, "warden")
	type place struct{ space, general, pinMe, deleteMe string }
	open := func(name string) place {
		spaceID, general := site.space(casey, name)
		for _, person := range []string{ada, bea} {
			site.join(person, site.invite(casey, spaceID))
		}
		site.addBot(casey, bot, spaceID)
		return place{space: spaceID, general: general,
			pinMe:    site.send(ada, general, "pin me").expect(t, "ok").str("message.id"),
			deleteMe: site.send(ada, general, "delete me").expect(t, "ok").str("message.id")}
	}
	stoop, yard := open("The Stoop"), open("Yard")
	reader := site.botToken(casey, bot, stoop.space, "space.read", "messages.read", "messages.post")
	full := site.botToken(casey, bot, stoop.space, "space.read", "messages.read", "messages.post",
		"messages.notify_entire_channel", "messages.moderate", "voice.join", "channels.manage", "members.manage", "space.manage")
	adaID, beaID := site.userID(ada), site.userID(bea)

	type call struct {
		name string
		do   func(token string, at place, channelID string) reply
	}
	calls := []call{
		{"UpdateSpace", func(token string, at place, _ string) reply {
			return site.rpc(token, chatService+"UpdateSpace", map[string]any{"spaceId": at.space, "description": "kept by a bot"})
		}},
		{"CreateChannel", func(token string, at place, _ string) reply {
			return site.rpc(token, chatService+"CreateChannel", map[string]any{"spaceId": at.space, "name": "bot-made"})
		}},
		{"UpdateChannel", func(token string, _ place, channelID string) reply {
			return site.rpc(token, chatService+"UpdateChannel", map[string]any{"channelId": channelID, "topic": "set by a bot"})
		}},
		{"ReorderChannels", func(token string, at place, channelID string) reply {
			return site.rpc(token, chatService+"ReorderChannels", map[string]any{"spaceId": at.space, "channelIds": []string{channelID, at.general}})
		}},
		{"SetMessagePinned", func(token string, at place, _ string) reply {
			return site.rpc(token, chatService+"SetMessagePinned", map[string]any{"messageId": at.pinMe, "pinned": true})
		}},
		{"DeleteMessage of someone else's", func(token string, at place, _ string) reply {
			return site.rpc(token, chatService+"DeleteMessage", map[string]any{"messageId": at.deleteMe})
		}},
		{"ListMessageReports", func(token string, at place, _ string) reply {
			return site.rpc(token, chatService+"ListMessageReports", map[string]any{"spaceId": at.space})
		}},
		{"CreateGroup", func(token string, at place, _ string) reply {
			return site.rpc(token, chatService+"CreateGroup", map[string]any{"spaceId": at.space, "handle": "crew", "name": "Crew", "userIds": []string{adaID}})
		}},
		{"ListBans", func(token string, at place, _ string) reply {
			return site.rpc(token, chatService+"ListBans", map[string]any{"spaceId": at.space})
		}},
		{"DeleteChannel", func(token string, _ place, channelID string) reply {
			return site.rpc(token, chatService+"DeleteChannel", map[string]any{"channelId": channelID})
		}},
		{"KickMember", func(token string, at place, _ string) reply {
			return site.rpc(token, chatService+"KickMember", map[string]any{"spaceId": at.space, "userId": adaID})
		}},
		{"BanMember", func(token string, at place, _ string) reply {
			return site.rpc(token, chatService+"BanMember", map[string]any{"spaceId": at.space, "userId": beaID})
		}},
	}

	// Refused: the reader in its own space, everything in the other.
	for _, refused := range []struct {
		who, token string
		at         place
	}{{"the reader in its own space", reader, stoop}, {"the full token in another space", full, yard}} {
		for _, each := range calls {
			if got := each.do(refused.token, refused.at, refused.at.general); got.code() != "permission_denied" {
				t.Errorf("%s: %s answered %s", refused.who, each.name, got.raw)
			}
		}
	}

	// Allowed: the full token in its own space, each in turn.
	made := ""
	for _, each := range calls {
		channelID := made
		got := each.do(full, stoop, channelID)
		if got.code() != "ok" {
			t.Errorf("the full token in its own space: %s answered %s", each.name, got.raw)
			continue
		}
		if each.name == "CreateChannel" {
			made = got.str("channel.id")
		}
	}
	if bans := site.rpc(casey, chatService+"ListBans", map[string]any{"spaceId": yard.space}).expect(t, "ok").list("bans"); len(bans) != 0 {
		t.Errorf("bans in the other space = %v", bans)
	}
	site.send(ada, yard.general, "still in the yard").expect(t, "ok")
}
