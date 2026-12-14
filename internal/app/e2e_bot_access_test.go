package app_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// GetBotAccess: a bot's profile shows what it may do in a space to that
// space's admins and owner, and to server admins; nobody else learns
// anything from it, not even whether the account is a bot.

// accessSite: casey runs the server. olive owns Yard, where adam is an
// admin and mia a member; otto owns Shed and is a member of Yard. sam is
// a second server admin in no space, nora is in no space at all.
type accessSite struct {
	*harness
	casey, sam, olive, adam, mia, otto, nora string
	yard, yardGeneral, yardNews              string
	shed                                     string
}

func newAccessSite(t *testing.T) *accessSite {
	t.Helper()
	site := &accessSite{harness: newHarness(t)}
	base := site.harness
	site.casey = base.person("casey")
	base.rpc(site.casey, instanceService+"UpdateSettings", map[string]any{"spaceCreation": "SPACE_CREATION_POLICY_EVERYONE"}).expect(t, "ok")
	site.sam, site.olive, site.adam = base.person("sam"), base.person("olive"), base.person("adam")
	site.mia, site.otto, site.nora = base.person("mia"), base.person("otto"), base.person("nora")
	base.rpc(site.casey, instanceService+"SetUserRole", map[string]any{"userId": base.userID(site.sam), "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")

	site.yard, site.yardGeneral = base.space(site.olive, "Yard")
	for _, person := range []string{site.adam, site.mia, site.otto, site.casey} {
		base.join(person, base.invite(site.olive, site.yard))
	}
	base.rpc(site.olive, "stoop.chat.v1.ChatService/SetMemberRole", map[string]any{
		"spaceId": site.yard, "userId": base.userID(site.adam), "role": "SPACE_ROLE_ADMIN",
	}).expect(t, "ok")
	site.yardNews = base.rpc(site.olive, "stoop.chat.v1.ChatService/CreateChannel", map[string]any{
		"spaceId": site.yard, "name": "news", "kind": "CHANNEL_KIND_TEXT",
	}).expect(t, "ok").str("channel.id")
	site.shed, _ = base.space(site.otto, "Shed")
	return site
}

func (s *accessSite) access(caller, botID string) reply {
	s.t.Helper()
	return s.rpc(caller, integrationService+"GetBotAccess", map[string]any{"botUserId": botID})
}

// spaceAccess is the answer's entry for one space, nil when it has none.
func spaceAccess(answer reply, spaceID string) map[string]any {
	for _, item := range answer.list("access.spaces") {
		entry, _ := item.(map[string]any)
		if entry["spaceId"] == spaceID {
			return entry
		}
	}
	return nil
}

func spaceIDsOf(answer reply) []string {
	var out []string
	for _, item := range answer.list("access.spaces") {
		entry, _ := item.(map[string]any)
		id, _ := entry["spaceId"].(string)
		out = append(out, id)
	}
	slices.Sort(out)
	return out
}

func sortedStrings(items []any) []string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		text, _ := item.(string)
		out = append(out, text)
	}
	slices.Sort(out)
	return out
}

func TestE2EBotAccessFollowsWhoOverseesTheSpace(t *testing.T) {
	site := newAccessSite(t)
	bot := site.bot(site.casey, "deploy")
	site.addBot(site.casey, bot, site.yard)
	site.addBot(site.casey, bot, site.shed)
	// Two tokens for Yard, combined; one for Shed.
	site.botToken(site.casey, bot, site.yard, "space.read", "messages.read")
	site.botToken(site.casey, bot, site.yard, "messages.post", "messages.post_announcements")
	site.botToken(site.casey, bot, site.shed, "space.read")
	site.hook(site.casey, bot, site.yardNews, "Build status")

	yardPerms := []string{
		"PERMISSION_MESSAGES_POST", "PERMISSION_MESSAGES_POST_ANNOUNCEMENTS",
		"PERMISSION_MESSAGES_READ", "PERMISSION_SPACE_READ",
	}
	want := func(caller, name string, spaces ...string) reply {
		t.Helper()
		got := site.access(caller, bot).expect(t, "ok")
		slices.Sort(spaces)
		if ids := spaceIDsOf(got); !slices.Equal(ids, spaces) {
			t.Errorf("%s: want spaces %v, got %v", name, spaces, ids)
		}
		return got
	}

	// The owner and an admin of Yard see Yard alone, with the creator.
	for name, caller := range map[string]string{"owner": site.olive, "space admin": site.adam} {
		got := want(caller, name, site.yard)
		if perms := sortedStrings(spaceAccess(got, site.yard)["permissions"].([]any)); !slices.Equal(perms, yardPerms) {
			t.Errorf("%s: want the two tokens combined %v, got %v", name, yardPerms, perms)
		}
		hooks, _ := spaceAccess(got, site.yard)["webhooks"].([]any)
		if len(hooks) != 1 || hooks[0].(map[string]any)["channelId"] != site.yardNews || hooks[0].(map[string]any)["name"] != "Build status" {
			t.Errorf("%s: want the webhook into #news, got %v", name, hooks)
		}
		if got.str("access.creator.username") != "casey" {
			t.Errorf("%s: want casey as the creator, got %q", name, got.str("access.creator.username"))
		}
		if got.body["access"].(map[string]any)["stopped"] == true {
			t.Errorf("%s: a running bot reads as stopped", name)
		}
	}
	// otto owns Shed and is only a member of Yard: Shed alone.
	if got := want(site.otto, "another space's owner", site.shed); len(spaceAccess(got, site.shed)["permissions"].([]any)) != 1 {
		t.Errorf("want Shed's one permission, got %v", spaceAccess(got, site.shed))
	}
	// A server admin sees every space the bot is in, member of it or not.
	want(site.casey, "server admin in Yard", site.yard, site.shed)
	want(site.sam, "server admin in no space", site.yard, site.shed)

	// An ordinary member and someone in no space get nothing.
	for name, caller := range map[string]string{"member": site.mia, "non-member": site.nora} {
		if got := site.access(caller, bot).expect(t, "ok"); got.raw != "{}" {
			t.Errorf("%s: want an empty answer, got %s", name, got.raw)
		}
	}
	// Token names, makers and last use stay in ListBots.
	raw := site.access(site.olive, bot).raw
	for _, detail := range []string{"probe", "lastUsedAt", "hint"} {
		if strings.Contains(raw, detail) {
			t.Errorf("the answer carries token details (%s): %s", detail, raw)
		}
	}
}

// "Not a bot", "no such account" and "a bot in no space you oversee" read
// the same, so the call tells nobody which accounts are bots.
func TestE2EBotAccessAnswersAlikeWhenThereIsNothingToSee(t *testing.T) {
	site := newAccessSite(t)
	bot := site.bot(site.casey, "deploy")
	site.addBot(site.casey, bot, site.yard)
	site.botToken(site.casey, bot, site.yard, "space.read")

	for name, caller := range map[string]string{"member": site.mia, "another space's owner": site.otto} {
		bots := site.access(caller, bot).expect(t, "ok")
		person := site.access(caller, site.userID(site.olive)).expect(t, "ok")
		nobody := site.access(caller, uuid.NewString()).expect(t, "ok")
		if bots.raw != person.raw || bots.raw != nobody.raw || bots.status != person.status || bots.status != nobody.status {
			t.Errorf("%s: answers differ: bot %d %s, person %d %s, nobody %d %s", name,
				bots.status, bots.raw, person.status, person.raw, nobody.status, nobody.raw)
		}
	}
	// The owner learns no more about a person or an unknown id either.
	if got := site.access(site.olive, site.userID(site.mia)).expect(t, "ok"); got.raw != "{}" {
		t.Errorf("a person reads as something: %s", got.raw)
	}
	if got := site.access(site.olive, uuid.NewString()).expect(t, "ok"); got.raw != "{}" {
		t.Errorf("an unknown id reads as something: %s", got.raw)
	}
}

func TestE2EBotAccessStatesAndEmptySpaces(t *testing.T) {
	site := newAccessSite(t)
	idle := site.bot(site.casey, "idle")
	site.addBot(site.casey, idle, site.yard)
	hookOnly := site.bot(site.casey, "alerts")
	site.addBot(site.casey, hookOnly, site.yard)
	site.hook(site.casey, hookOnly, site.yardGeneral, "Uptime")
	retired := site.bot(site.casey, "retired")
	site.addBot(site.casey, retired, site.yard)
	site.botToken(site.casey, retired, site.yard, "space.read")
	site.hook(site.casey, retired, site.yardGeneral, "Old alerts")
	site.rpc(site.casey, integrationService+"DeactivateBot", map[string]any{"id": retired}).expect(t, "ok")
	// A webhook turned off is not something the bot posts through.
	quiet := site.bot(site.casey, "quiet")
	site.addBot(site.casey, quiet, site.yard)
	quietHook, _ := site.hook(site.casey, quiet, site.yardGeneral, "Paused")
	site.rpc(site.casey, integrationService+"UpdateIncoming", map[string]any{"id": quietHook, "enabled": false}).expect(t, "ok")
	if entry := spaceAccess(site.access(site.olive, quiet).expect(t, "ok"), site.yard); entry == nil || entry["webhooks"] != nil {
		t.Errorf("a webhook that is off is listed: %v", entry)
	}

	// No token: the space is there, with nothing it may do.
	got := site.access(site.olive, idle).expect(t, "ok")
	if entry := spaceAccess(got, site.yard); entry == nil || entry["permissions"] != nil || entry["webhooks"] != nil {
		t.Errorf("want Yard with nothing in it, got %v", entry)
	}
	// Only a webhook: its channel, and no permissions.
	got = site.access(site.olive, hookOnly).expect(t, "ok")
	entry := spaceAccess(got, site.yard)
	if entry == nil || entry["permissions"] != nil {
		t.Fatalf("want Yard without permissions, got %v", entry)
	}
	if hooks, _ := entry["webhooks"].([]any); len(hooks) != 1 || hooks[0].(map[string]any)["channelId"] != site.yardGeneral {
		t.Errorf("want the webhook into #general, got %v", entry["webhooks"])
	}
	// Deactivated: said so, and it may do nothing.
	got = site.access(site.olive, retired).expect(t, "ok")
	if got.str("access.deactivatedAt") == "" {
		t.Errorf("want the deactivation, got %s", got.raw)
	}
	if entry := spaceAccess(got, site.yard); entry == nil || entry["permissions"] != nil || entry["webhooks"] != nil {
		t.Errorf("a deactivated bot may still do something: %v", entry)
	}

	// Stopped: its creator is deactivated.
	site.rpc(site.casey, instanceService+"SetUserRole", map[string]any{"userId": site.userID(site.adam), "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")
	adams := site.bot(site.adam, "adams")
	site.addBot(site.adam, adams, site.yard)
	site.rpc(site.casey, instanceService+"SetUserActive", map[string]any{"userId": site.userID(site.adam), "active": false}).expect(t, "ok")
	if got := site.access(site.olive, adams).expect(t, "ok"); got.body["access"].(map[string]any)["stopped"] != true {
		t.Errorf("want a stopped bot, got %s", got.raw)
	}
}

// Who may ask: a person by session or by a personal token that reads
// spaces; never a bot or a webhook.
func TestE2EBotAccessCallers(t *testing.T) {
	site := newAccessSite(t)
	bot := site.bot(site.casey, "deploy")
	site.addBot(site.casey, bot, site.yard)
	botToken := site.botToken(site.casey, bot, site.yard, "space.read", "messages.read")
	_, hookURL := site.hook(site.casey, bot, site.yardGeneral, "Build status")
	hookToken := hookURL[strings.LastIndex(hookURL, "/")+1:]

	site.access(botToken, bot).expect(t, "permission_denied")
	// A webhook's token is no credential for the API at all.
	site.access(hookToken, bot).expect(t, "unauthenticated")
	reader := site.pat(site.olive, "space.read")
	if got := site.access(reader, bot).expect(t, "ok"); spaceAccess(got, site.yard) == nil {
		t.Errorf("a personal token that reads spaces sees nothing: %s", got.raw)
	}
	site.access(site.pat(site.olive, "messages.read"), bot).expect(t, "permission_denied")
}

// A webhook into a private channel is shown only to those who can read
// the channel, as the space's webhook list shows it: a space admin who is
// not in it does not learn of it.
func TestE2EBotAccessHidesPrivateChannelsTheCallerIsNotIn(t *testing.T) {
	site := newAccessSite(t)
	secret := site.rpc(site.olive, "stoop.chat.v1.ChatService/CreateChannel", map[string]any{
		"spaceId": site.yard, "name": "secret", "kind": "CHANNEL_KIND_TEXT", "private": true,
	}).expect(t, "ok").str("channel.id")
	site.rpc(site.olive, "stoop.chat.v1.ChatService/AddChannelMembers", map[string]any{
		"channelId": secret, "userIds": []string{site.userID(site.casey)},
	}).expect(t, "ok")
	bot := site.bot(site.casey, "deploy")
	site.addBot(site.casey, bot, site.yard)
	site.hook(site.casey, bot, secret, "Hidden")
	hookIn := func(caller string) bool {
		t.Helper()
		entry := spaceAccess(site.access(caller, bot).expect(t, "ok"), site.yard)
		if entry == nil {
			t.Fatal("the space is missing")
		}
		hooks, _ := entry["webhooks"].([]any)
		return len(hooks) == 1 && hooks[0].(map[string]any)["channelId"] == secret
	}

	if hookIn(site.adam) {
		t.Error("a space admin outside the private channel sees its webhook")
	}
	if site.rpc(site.adam, integrationService+"ListWebhooks", map[string]any{"spaceId": site.yard}).expect(t, "ok").list("incoming") != nil {
		t.Error("the space's webhook list shows it to them too")
	}
	if !hookIn(site.olive) {
		t.Error("the owner, in the channel, does not see its webhook")
	}
	if !hookIn(site.sam) {
		t.Error("a server admin does not see its webhook")
	}
	site.rpc(site.olive, "stoop.chat.v1.ChatService/AddChannelMembers", map[string]any{
		"channelId": secret, "userIds": []string{site.userID(site.adam)},
	}).expect(t, "ok")
	if !hookIn(site.adam) {
		t.Error("a space admin in the private channel does not see its webhook")
	}
}

// A server admin sees every space only through a credential that may
// manage integrations, as ListBots asks; a token that only reads spaces
// is judged by its person's role in each space.
func TestE2EBotAccessServerAdminNeedsTheCredential(t *testing.T) {
	site := newAccessSite(t)
	bot := site.bot(site.casey, "deploy")
	site.addBot(site.casey, bot, site.yard)
	site.addBot(site.casey, bot, site.shed)

	// casey is a server admin and an ordinary member of Yard; sam is a
	// server admin in no space.
	for name, session := range map[string]string{"member of Yard": site.casey, "in no space": site.sam} {
		reader := site.pat(session, "space.read")
		if got := site.access(reader, bot).expect(t, "ok"); got.raw != "{}" {
			t.Errorf("server admin %s, by a reading token: want nothing, got %s", name, got.raw)
		}
		site.rpc(reader, integrationService+"ListBots", map[string]any{}).expect(t, "permission_denied")
		if got := site.access(session, bot).expect(t, "ok"); len(spaceIDsOf(got)) != 2 {
			t.Errorf("server admin %s, by session: want both spaces, got %s", name, got.raw)
		}
	}
	// The owner of Yard, by a reading token, still sees Yard.
	if got := site.access(site.pat(site.olive, "space.read"), bot).expect(t, "ok"); spaceAccess(got, site.yard) == nil {
		t.Errorf("the owner's reading token sees nothing: %s", got.raw)
	}
}
