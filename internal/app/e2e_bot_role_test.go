package app_test

import (
	"context"
	"testing"
)

// memberRoles is a space's member list as the wire gives it: each user
// id's role, and the ids in the order listed.
func (h *harness) memberRoles(token, spaceID string) (map[string]string, []string) {
	h.t.Helper()
	roles, order := map[string]string{}, []string{}
	for _, member := range h.rpc(token, chatService+"ListMembers", map[string]any{"spaceId": spaceID}).expect(h.t, "ok").list("members") {
		if object, ok := member.(map[string]any); ok {
			id, _ := object["userId"].(string)
			roles[id], _ = object["role"].(string)
			order = append(order, id)
		}
	}
	return roles, order
}

// The Bot role is every bot's and only a bot's: nothing assigns it, takes
// it away or makes a bot an owner, and admins act on a bot as on a member.
func TestE2EBotRoleIsFixed(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey") // the server admin, and the space's owner
	stoop, _ := site.space(casey, "The Stoop")
	ada, dee := site.person("ada"), site.person("dee")
	for _, person := range []string{ada, dee} {
		site.join(person, site.invite(casey, stoop))
	}
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{
		"spaceId": stoop, "userId": site.userID(dee), "role": "SPACE_ROLE_ADMIN",
	}).expect(t, "ok")
	warden, uptime := site.bot(casey, "warden"), site.bot(casey, "uptime")
	site.addBot(casey, warden, stoop)
	site.addBot(casey, uptime, stoop)

	roles, order := site.memberRoles(ada, stoop)
	if roles[warden] != "SPACE_ROLE_BOT" || roles[uptime] != "SPACE_ROLE_BOT" {
		t.Errorf("bot roles = %s, %s", roles[warden], roles[uptime])
	}
	if len(order) != 5 || roles[order[3]] != "SPACE_ROLE_BOT" || roles[order[4]] != "SPACE_ROLE_BOT" {
		t.Errorf("bots should be listed after people: %v", order)
	}

	// Nobody promotes or demotes a bot, and nobody is given its role.
	for _, by := range []string{casey, dee} {
		for _, role := range []string{"SPACE_ROLE_ADMIN", "SPACE_ROLE_MEMBER"} {
			site.rpc(by, chatService+"SetMemberRole", map[string]any{"spaceId": stoop, "userId": warden, "role": role}).
				expect(t, "failed_precondition", "a bot's role can't be changed")
		}
	}
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{"spaceId": stoop, "userId": site.userID(ada), "role": "SPACE_ROLE_BOT"}).
		expect(t, "invalid_argument", "Bot role")
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{"spaceId": stoop, "userId": warden, "role": "SPACE_ROLE_BOT"}).
		expect(t, "failed_precondition", "a bot's role can't be changed")
	site.rpc(casey, chatService+"TransferOwnership", map[string]any{"spaceId": stoop, "userId": warden}).
		expect(t, "failed_precondition", "a bot can't own a space")
	if roles, _ := site.memberRoles(casey, stoop); roles[warden] != "SPACE_ROLE_BOT" || roles[site.userID(ada)] != "SPACE_ROLE_MEMBER" || roles[site.userID(casey)] != "SPACE_ROLE_OWNER" {
		t.Errorf("roles after the refusals = %v", roles)
	}

	// A space admin removes a bot as it would a member.
	site.rpc(dee, chatService+"KickMember", map[string]any{"spaceId": stoop, "userId": uptime}).expect(t, "ok")
	site.rpc(dee, chatService+"BanMember", map[string]any{"spaceId": stoop, "userId": warden}).expect(t, "ok")
	if roles, _ := site.memberRoles(casey, stoop); len(roles) != 3 {
		t.Errorf("members after an admin removed both bots = %v", roles)
	}
	site.rpc(casey, "stoop.integrations.v1.IntegrationService/AddBotToSpace", map[string]any{"botUserId": warden, "spaceId": stoop}).
		expect(t, "permission_denied")
}

// What a bot whose token carries members.manage may do: kick, ban and
// unban members, and nothing to an admin, the owner or another bot; no
// role change, no adding people, no ban of someone outside the space.
func TestE2EBotManagesMembersOnly(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	ada, bea, dee, cat := site.person("ada"), site.person("bea"), site.person("dee"), site.person("cat")
	for _, person := range []string{ada, bea, dee} {
		site.join(person, site.invite(casey, stoop))
	}
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{
		"spaceId": stoop, "userId": site.userID(dee), "role": "SPACE_ROLE_ADMIN",
	}).expect(t, "ok")
	warden, uptime := site.bot(casey, "warden"), site.bot(casey, "uptime")
	site.addBot(casey, warden, stoop)
	site.addBot(casey, uptime, stoop)
	manages := site.botToken(casey, warden, stoop, "space.read", "members.manage")
	posts := site.botToken(casey, warden, stoop, "space.read", "messages.post")
	target := func(userID string) map[string]any { return map[string]any{"spaceId": stoop, "userId": userID} }

	// The credential still decides: without the grant, nothing.
	site.rpc(posts, chatService+"KickMember", target(site.userID(ada))).expect(t, "permission_denied")

	// Never an admin, the owner or another bot.
	for _, out := range []string{site.userID(dee), site.userID(casey), uptime} {
		site.rpc(manages, chatService+"KickMember", target(out)).expect(t, "permission_denied")
		site.rpc(manages, chatService+"BanMember", target(out)).expect(t, "permission_denied")
	}
	// Never a role, in either direction.
	site.rpc(manages, chatService+"SetMemberRole", map[string]any{"spaceId": stoop, "userId": site.userID(ada), "role": "SPACE_ROLE_ADMIN"}).
		expect(t, "permission_denied", "a bot can't change anyone's role")
	site.rpc(manages, chatService+"SetMemberRole", map[string]any{"spaceId": stoop, "userId": site.userID(dee), "role": "SPACE_ROLE_MEMBER"}).
		expect(t, "permission_denied", "a bot can't change anyone's role")
	// Never adding a person, nor banning one who is not in the space.
	site.rpc(manages, chatService+"AddMember", target(site.userID(cat))).expect(t, "permission_denied", "a bot can't add people")
	site.rpc(manages, chatService+"BanMember", target(site.userID(cat))).expect(t, "permission_denied", "member of the space")
	if roles, _ := site.memberRoles(casey, stoop); len(roles) != 6 || roles[site.userID(dee)] != "SPACE_ROLE_ADMIN" || roles[site.userID(ada)] != "SPACE_ROLE_MEMBER" {
		t.Errorf("members after the refusals = %v", roles)
	}
	if bans := site.rpc(casey, chatService+"ListBans", map[string]any{"spaceId": stoop}).expect(t, "ok").list("bans"); len(bans) != 0 {
		t.Errorf("bans after the refusals = %v", bans)
	}

	// Nor a server admin who joined as a member: they hold admin here.
	// A space admin still removes them, as before.
	eve := site.person("eve")
	site.rpc(casey, "stoop.instance.v1.InstanceService/SetUserRole", map[string]any{"userId": site.userID(eve), "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")
	site.join(eve, site.invite(casey, stoop))
	if roles, _ := site.memberRoles(casey, stoop); roles[site.userID(eve)] != "SPACE_ROLE_MEMBER" {
		t.Fatalf("the server admin joined as %s, want a member", roles[site.userID(eve)])
	}
	site.rpc(manages, chatService+"KickMember", target(site.userID(eve))).expect(t, "permission_denied", "a bot can only")
	site.rpc(manages, chatService+"BanMember", target(site.userID(eve))).expect(t, "permission_denied", "a bot can only")
	site.send(eve, general, "still here").expect(t, "ok")
	site.rpc(dee, chatService+"KickMember", target(site.userID(eve))).expect(t, "ok")
	site.join(eve, site.invite(casey, stoop))
	site.rpc(dee, chatService+"BanMember", target(site.userID(eve))).expect(t, "ok")
	site.rpc(casey, chatService+"UnbanMember", target(site.userID(eve))).expect(t, "ok")

	// Members: kicked, banned, listed and unbanned.
	site.rpc(manages, chatService+"KickMember", target(site.userID(ada))).expect(t, "ok")
	site.rpc(manages, chatService+"BanMember", target(site.userID(bea))).expect(t, "ok")
	site.send(ada, general, "still here?").expect(t, "permission_denied")
	if bans := site.rpc(manages, chatService+"ListBans", map[string]any{"spaceId": stoop}).expect(t, "ok").list("bans"); len(bans) != 1 {
		t.Errorf("the bot lists %d bans, want 1", len(bans))
	}
	code := site.invite(casey, stoop)
	site.rpc(bea, chatService+"JoinSpace", map[string]any{"code": code}).expect(t, "permission_denied")
	// Mention groups are members.manage's, for a bot as for an admin.
	group := map[string]any{"spaceId": stoop, "handle": "gardeners", "name": "Gardeners", "userIds": []string{site.userID(dee)}}
	site.rpc(posts, chatService+"CreateGroup", group).expect(t, "permission_denied")
	groupID := site.rpc(manages, chatService+"CreateGroup", group).expect(t, "ok").str("group.id")
	renamed := map[string]any{"groupId": groupID, "handle": "gardeners", "name": "Garden crew", "userIds": []string{site.userID(dee)}}
	site.rpc(posts, chatService+"UpdateGroup", renamed).expect(t, "permission_denied")
	if name := site.rpc(manages, chatService+"UpdateGroup", renamed).expect(t, "ok").str("group.name"); name != "Garden crew" {
		t.Errorf("the group after the bot's update is named %q", name)
	}
	site.rpc(posts, chatService+"DeleteGroup", map[string]any{"groupId": groupID}).expect(t, "permission_denied")
	site.rpc(manages, chatService+"DeleteGroup", map[string]any{"groupId": groupID}).expect(t, "ok")

	// Unbanning is a person's: the bot is refused and the ban holds.
	site.rpc(manages, chatService+"UnbanMember", target(site.userID(bea))).expect(t, "permission_denied", "a bot can't unban anyone")
	site.rpc(bea, chatService+"JoinSpace", map[string]any{"code": code}).expect(t, "permission_denied")
	site.rpc(dee, chatService+"UnbanMember", target(site.userID(bea))).expect(t, "ok")
	site.join(bea, code)
}

// Invites add people by another route, so a bot never creates, lists or
// revokes one: no bot credential carries an invite permission, and the
// handlers refuse a bot whatever its credential carries, which a
// credential inserted behind minting's back shows. A space admin still
// does all four.
func TestE2EBotNeverHandlesInvites(t *testing.T) {
	site, pool := newHarnessWithPool(t)
	casey := site.person("casey")
	stoop, _ := site.space(casey, "The Stoop")
	dee := site.person("dee")
	site.join(dee, site.invite(casey, stoop))
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{
		"spaceId": stoop, "userId": site.userID(dee), "role": "SPACE_ROLE_ADMIN",
	}).expect(t, "ok")
	warden := site.bot(casey, "warden")
	site.addBot(casey, warden, stoop)
	site.mintBotToken(casey, warden, stoop, "space.read", "invites.create").expect(t, "invalid_argument", "create invites")
	site.mintBotToken(casey, warden, stoop, "space.read", "invites.manage").expect(t, "invalid_argument", "revoke other people's invites")
	token := insertCredential(t, pool, warden, "personal_token", false, "{space.read,invites.create,invites.manage}")
	inviteID := site.rpc(casey, chatService+"CreateInvite", map[string]any{"spaceId": stoop}).expect(t, "ok").str("invite.id")

	const refusal = "a bot can't create or manage invites"
	site.rpc(token, chatService+"CreateInvite", map[string]any{"spaceId": stoop}).expect(t, "permission_denied", refusal)
	site.rpc(token, chatService+"ListInvites", map[string]any{"spaceId": stoop}).expect(t, "permission_denied", refusal)
	site.rpc(token, chatService+"ListInviteUses", map[string]any{"inviteId": inviteID}).expect(t, "permission_denied", refusal)
	site.rpc(token, chatService+"RevokeInvite", map[string]any{"inviteId": inviteID}).expect(t, "permission_denied", refusal)

	// The invite is untouched, and an admin does all four.
	listed := site.rpc(dee, chatService+"ListInvites", map[string]any{"spaceId": stoop}).expect(t, "ok").list("invites")
	if len(listed) != 2 {
		t.Fatalf("the admin lists %d invites, want 2", len(listed))
	}
	for _, invite := range listed {
		if object, ok := invite.(map[string]any); ok && object["revokedAt"] != nil {
			t.Errorf("an invite was revoked: %v", object)
		}
	}
	site.rpc(dee, chatService+"CreateInvite", map[string]any{"spaceId": stoop}).expect(t, "ok")
	site.rpc(dee, chatService+"ListInviteUses", map[string]any{"inviteId": inviteID}).expect(t, "ok")
	site.rpc(dee, chatService+"RevokeInvite", map[string]any{"inviteId": inviteID}).expect(t, "ok")
}

// Managing is not reading, for a bot without exception: with
// channels.manage it neither reads a private channel it was not put in
// nor changes who is in one. An admin puts it in and takes it out: a bot
// does not leave a private channel on its own, since leaving needs an
// account permission no bot token carries.
func TestE2EBotAndPrivateChannelPeople(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, _ := site.space(casey, "The Stoop")
	ada, dee := site.person("ada"), site.person("dee")
	for _, person := range []string{ada, dee} {
		site.join(person, site.invite(casey, stoop))
	}
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{
		"spaceId": stoop, "userId": site.userID(dee), "role": "SPACE_ROLE_ADMIN",
	}).expect(t, "ok")
	warden := site.bot(casey, "warden")
	site.addBot(casey, warden, stoop)
	token := site.botToken(casey, warden, stoop, "space.read", "messages.read", "messages.post", "channels.manage")
	captains := site.rpc(casey, chatService+"CreateChannel", map[string]any{"spaceId": stoop, "name": "captains", "private": true}).
		expect(t, "ok").str("channel.id")
	site.send(casey, captains, "the plan").expect(t, "ok")
	site.rpc(casey, chatService+"AddChannelMembers", map[string]any{"channelId": captains, "userIds": []string{site.userID(ada)}}).expect(t, "ok")

	const refusal = "a bot can't change who is in a private channel"
	if code := site.list(token, captains).code(); code == "ok" {
		t.Fatal("a bot read a private channel it is not in")
	}
	site.rpc(token, chatService+"AddChannelMembers", map[string]any{"channelId": captains, "userIds": []string{warden}}).
		expect(t, "permission_denied", refusal)
	site.rpc(token, chatService+"AddChannelMembers", map[string]any{"channelId": captains, "userIds": []string{site.userID(dee)}}).
		expect(t, "permission_denied", refusal)
	site.rpc(token, chatService+"RemoveChannelMember", map[string]any{"channelId": captains, "userId": site.userID(casey)}).
		expect(t, "permission_denied", refusal)
	if code := site.list(token, captains).code(); code == "ok" {
		t.Error("a bot read a private channel after trying to get in")
	}
	site.send(casey, captains, "still mine").expect(t, "ok")
	site.send(ada, captains, "and mine").expect(t, "ok")
	// The rest of channels.manage is the bot's as before. A private
	// channel it makes holds the bot alone: it can add nobody.
	site.rpc(token, chatService+"CreateChannel", map[string]any{"spaceId": stoop, "name": "alerts"}).expect(t, "ok")
	own := site.rpc(token, chatService+"CreateChannel", map[string]any{"spaceId": stoop, "name": "bot-notes", "private": true}).
		expect(t, "ok").str("channel.id")
	site.rpc(token, chatService+"AddChannelMembers", map[string]any{"channelId": own, "userIds": []string{site.userID(ada)}}).
		expect(t, "permission_denied", refusal)
	if code := site.list(ada, own).code(); code == "ok" {
		t.Error("someone read the bot's private channel without being in it")
	}

	// An admin outside the channel still manages its people, and puts
	// the bot in; the bot then reads, and the admin takes it out.
	site.rpc(dee, chatService+"RemoveChannelMember", map[string]any{"channelId": captains, "userId": site.userID(ada)}).expect(t, "ok")
	site.rpc(dee, chatService+"AddChannelMembers", map[string]any{"channelId": captains, "userIds": []string{warden}}).expect(t, "ok")
	site.list(token, captains).expect(t, "ok")
	site.rpc(token, chatService+"RemoveChannelMember", map[string]any{"channelId": captains, "userId": site.userID(casey)}).
		expect(t, "permission_denied", refusal)
	// Leaving is gated on preferences.manage, which a bot token can't
	// carry: an admin takes the bot out.
	site.rpc(token, chatService+"LeaveChannel", map[string]any{"channelId": captains}).expect(t, "permission_denied")
	site.mintBotToken(casey, warden, stoop, "space.read", "preferences.manage").expect(t, "invalid_argument", "change your preferences")
	site.rpc(dee, chatService+"RemoveChannelMember", map[string]any{"channelId": captains, "userId": warden}).expect(t, "ok")
	if code := site.list(token, captains).code(); code == "ok" {
		t.Error("a bot read a private channel it was taken out of")
	}
}

// A bot is never a moderator: a report raises nothing for it, whatever
// its token carries. It still files a report, and still posts in an
// announcement channel, as before the Bot role.
func TestE2EBotIsNotAModerator(t *testing.T) {
	site, pool := newHarnessWithPool(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	ada, bea, dee := site.person("ada"), site.person("bea"), site.person("dee")
	for _, person := range []string{ada, bea, dee} {
		site.join(person, site.invite(casey, stoop))
	}
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{
		"spaceId": stoop, "userId": site.userID(dee), "role": "SPACE_ROLE_ADMIN",
	}).expect(t, "ok")
	warden := site.bot(casey, "warden")
	site.addBot(casey, warden, stoop)
	token := site.botToken(casey, warden, stoop, "space.read", "messages.read", "messages.post", "messages.moderate")
	// A bot token can't read an activity feed, so the rows are counted
	// in the database.
	reportItems := func(userID string) int {
		t.Helper()
		var count int
		if err := pool.QueryRow(context.Background(),
			`SELECT count(*) FROM activity_items WHERE user_id = $1 AND kind = 'report'`, userID).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}

	byBea := site.send(bea, general, "buy my coins").expect(t, "ok").str("message.id")
	site.reportMessage(ada, byBea).expect(t, "ok")
	if got := reportItems(site.userID(dee)); got != 1 {
		t.Fatalf("the admin has %d report items, want 1", got)
	}
	if got := reportItems(warden); got != 0 {
		t.Errorf("the bot has %d report items, want none", got)
	}
	// With messages.moderate it still reads the space's reports by asking.
	if open := site.reports(token, stoop, false); len(open) != 1 {
		t.Errorf("the bot lists %d open reports, want 1", len(open))
	}

	// Filing takes messages.report on a bot's token, beside reading.
	reads := site.botToken(casey, warden, stoop, "space.read", "messages.read")
	byAda := site.send(ada, general, "a second advert").expect(t, "ok").str("message.id")
	site.reportMessage(reads, byAda).expect(t, "permission_denied", "isn't allowed to report messages")
	reports := site.botToken(casey, warden, stoop, "space.read", "messages.read", "messages.report")
	site.reportMessage(reports, byAda).expect(t, "ok")
	if open := site.reports(casey, stoop, false); len(open) != 2 {
		t.Errorf("open cases after the bot's report = %d, want 2", len(open))
	}

	// An announcement channel takes a bot's post only with the grant.
	site.rpc(casey, chatService+"UpdateChannel", map[string]any{"channelId": general, "postPolicy": "CHANNEL_POST_POLICY_ADMINS"}).expect(t, "ok")
	site.send(token, general, "the gate is open").expect(t, "permission_denied", "isn't allowed to post in announcement channels")
	announces := site.botToken(casey, warden, stoop, "messages.post", "messages.post_announcements")
	site.send(announces, general, "the gate is open").expect(t, "ok")
	site.send(ada, general, "thanks").expect(t, "permission_denied", "announcement channel")
}
