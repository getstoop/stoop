package app_test

import (
	"slices"
	"testing"
)

// An admin deactivates a person: they leave other people's lists of
// people and the counts, a one-to-one conversation with them becomes
// read-only and no new one starts, while their messages, memberships and
// groups stay. Reactivating puts everything back.
func TestE2EDeactivatedLeavesLists(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey") // the admin
	ada := site.person("ada")
	bea := site.person("bea")
	adaID, beaID, caseyID := site.userID(ada), site.userID(bea), site.userID(casey)

	space, general := site.space(casey, "Porch")
	code := site.invite(casey, space)
	site.join(ada, code)
	site.join(bea, code)
	site.send(ada, general, "ada was here").expect(t, "ok")
	inner := site.rpc(casey, chatService+"CreateChannel", map[string]any{
		"spaceId": space, "name": "inner", "kind": "CHANNEL_KIND_TEXT", "private": true,
	}).expect(t, "ok").str("channel.id")
	site.rpc(casey, chatService+"AddChannelMembers", map[string]any{"channelId": inner, "userIds": []string{adaID, beaID}}).expect(t, "ok")
	group := site.rpc(casey, chatService+"CreateGroup", map[string]any{
		"spaceId": space, "handle": "crew", "name": "Crew", "userIds": []string{adaID, beaID},
	}).expect(t, "ok").str("group.id")
	pair := site.rpc(bea, chatService+"OpenDirectMessage", map[string]any{"userIds": []string{adaID}}).expect(t, "ok").str("directMessage.channel.id")
	site.send(ada, pair, "hello bea").expect(t, "ok")
	trio := site.rpc(bea, chatService+"OpenDirectMessage", map[string]any{"userIds": []string{adaID, caseyID}}).expect(t, "ok").str("directMessage.channel.id")

	ids := func(items []any, key string) []string {
		var out []string
		for _, item := range items {
			switch value := item.(type) {
			case string:
				out = append(out, value)
			case map[string]any:
				out = append(out, value[key].(string))
			}
		}
		slices.Sort(out)
		return out
	}
	members := func() []string {
		return ids(site.rpc(bea, chatService+"ListMembers", map[string]any{"spaceId": space}).expect(t, "ok").list("members"), "userId")
	}
	candidates := func() []string {
		return ids(site.rpc(bea, chatService+"ListDirectMessageCandidates", map[string]any{}).expect(t, "ok").list("users"), "id")
	}
	channelPeople := func() []string {
		return ids(site.rpc(bea, chatService+"ListChannelMembers", map[string]any{"channelId": inner}).expect(t, "ok").list("userIds"), "")
	}
	groupPeople := func() []string {
		for _, g := range site.rpc(bea, chatService+"ListGroups", map[string]any{"spaceId": space}).expect(t, "ok").list("groups") {
			if g := g.(map[string]any); g["id"] == group {
				people, _ := g["userIds"].([]any)
				return ids(people, "")
			}
		}
		t.Fatal("the group is gone")
		return nil
	}
	number := func(object map[string]any, key string) float64 {
		n, _ := object[key].(float64)
		return n
	}
	counts := func() (spaceCount, channelCount, inviteCount float64) {
		for _, s := range site.rpc(casey, chatService+"ListAllSpaces", map[string]any{}).expect(t, "ok").list("spaces") {
			if s := s.(map[string]any); s["id"] == space {
				spaceCount = number(s, "memberCount")
			}
		}
		for _, c := range site.rpc(casey, chatService+"ListAllChannels", map[string]any{"spaceId": space}).expect(t, "ok").list("channels") {
			if c := c.(map[string]any); c["channel"].(map[string]any)["id"] == inner {
				channelCount = number(c, "memberCount")
			}
		}
		preview := site.rpc("", chatService+"LookupInvite", map[string]any{"code": code}).expect(t, "ok")
		inviteCount = number(preview.body["preview"].(map[string]any), "memberCount")
		return spaceCount, channelCount, inviteCount
	}
	sorted := func(list ...string) []string {
		slices.Sort(list)
		return list
	}
	spaceBefore, channelBefore, inviteBefore := counts()
	if !slices.Contains(members(), adaID) || !slices.Contains(candidates(), adaID) ||
		!slices.Contains(channelPeople(), adaID) || !slices.Equal(groupPeople(), sorted(adaID, beaID)) {
		t.Fatal("ada is not listed before the deactivation")
	}

	site.rpc(casey, "stoop.instance.v1.InstanceService/SetUserActive", map[string]any{"userId": adaID, "active": false}).expect(t, "ok")

	// Off every list of people, and out of the counts.
	if slices.Contains(members(), adaID) {
		t.Error("ada is still in the member list")
	}
	if slices.Contains(candidates(), adaID) {
		t.Error("ada is still a new-message candidate")
	}
	if slices.Contains(channelPeople(), adaID) {
		t.Error("ada is still in the private channel's people")
	}
	if got := groupPeople(); !slices.Equal(got, []string{beaID}) {
		t.Errorf("the group lists %v, want bea alone", got)
	}
	spaceAfter, channelAfter, inviteAfter := counts()
	if spaceAfter != spaceBefore-1 || channelAfter != channelBefore-1 || inviteAfter != inviteBefore-1 {
		t.Errorf("counts after = space %v, channel %v, invite %v; before %v, %v, %v",
			spaceAfter, channelAfter, inviteAfter, spaceBefore, channelBefore, inviteBefore)
	}
	// Still found one at a time, and marked deactivated.
	site.rpc(bea, chatService+"GetMember", map[string]any{"spaceId": space, "userId": adaID}).expect(t, "ok")
	if profile := site.rpc(bea, "stoop.auth.v1.AuthService/GetUserProfile", map[string]any{"userId": adaID}).expect(t, "ok"); profile.body["profile"].(map[string]any)["deactivated"] != true {
		t.Errorf("profile = %s, want deactivated", profile.raw)
	}
	if author := site.message(bea, general, "ada was here")["author"].(map[string]any); author["deactivated"] != true || author["deleted"] != nil {
		t.Errorf("author = %v, want deactivated, not deleted", author)
	}

	// Saving the group without her keeps her; she can't be added anew.
	site.rpc(casey, chatService+"UpdateGroup", map[string]any{
		"groupId": group, "handle": "crew", "name": "Crew team", "userIds": []string{beaID},
	}).expect(t, "ok")
	refused := site.rpc(casey, chatService+"CreateGroup", map[string]any{
		"spaceId": space, "handle": "more", "name": "More", "userIds": []string{adaID, beaID},
	}).expect(t, "failed_precondition", "deactivated account can't be added")
	if refused.field() != "user_ids" {
		t.Errorf("the refusal names %q, want user_ids", refused.field())
	}

	// The conversation with her alone is read-only; the group goes on.
	site.send(bea, pair, "anyone?").expect(t, "failed_precondition", "deactivated, so the conversation is read-only")
	site.send(bea, trio, "still here").expect(t, "ok")
	// It still opens, so it can be read; no new one starts.
	if got := site.rpc(bea, chatService+"OpenDirectMessage", map[string]any{"userIds": []string{adaID}}).expect(t, "ok").str("directMessage.channel.id"); got != pair {
		t.Errorf("reopening the conversation gave %s, want %s", got, pair)
	}
	site.rpc(casey, chatService+"OpenDirectMessage", map[string]any{"userIds": []string{adaID}}).expect(t, "failed_precondition", "can't start a conversation with a deactivated account")

	site.rpc(casey, "stoop.instance.v1.InstanceService/SetUserActive", map[string]any{"userId": adaID, "active": true}).expect(t, "ok")

	// Everything is back.
	if !slices.Contains(members(), adaID) || !slices.Contains(candidates(), adaID) || !slices.Contains(channelPeople(), adaID) {
		t.Error("ada is not listed again after reactivation")
	}
	if got := groupPeople(); !slices.Equal(got, sorted(adaID, beaID)) {
		t.Errorf("the group lists %v after reactivation, want ada and bea", got)
	}
	if s, c, i := counts(); s != spaceBefore || c != channelBefore || i != inviteBefore {
		t.Errorf("counts after reactivation = %v, %v, %v; want %v, %v, %v", s, c, i, spaceBefore, channelBefore, inviteBefore)
	}
	if author := site.message(bea, general, "ada was here")["author"].(map[string]any); author["deactivated"] != nil {
		t.Errorf("author after reactivation = %v", author)
	}
	site.send(bea, pair, "welcome back").expect(t, "ok")
	site.rpc(casey, chatService+"OpenDirectMessage", map[string]any{"userIds": []string{adaID}}).expect(t, "ok")
}

// A bot whose creator is deactivated is only stopped and stays listed; a
// deactivated bot leaves the list.
func TestE2EDeactivatedBotLeavesLists(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	dora := site.person("dora")
	doraID := site.userID(dora)
	space, _ := site.space(casey, "Porch")
	site.join(dora, site.invite(casey, space))
	site.rpc(casey, "stoop.instance.v1.InstanceService/SetUserRole", map[string]any{"userId": doraID, "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")
	bot := site.bot(dora, "sprinkler")
	site.addBot(dora, bot, space)

	listed := func() []string {
		var out []string
		for _, m := range site.rpc(casey, chatService+"ListMembers", map[string]any{"spaceId": space}).expect(t, "ok").list("members") {
			out = append(out, m.(map[string]any)["userId"].(string))
		}
		return out
	}
	site.rpc(casey, "stoop.instance.v1.InstanceService/SetUserActive", map[string]any{"userId": doraID, "active": false}).expect(t, "ok")
	if got := listed(); slices.Contains(got, doraID) || !slices.Contains(got, bot) {
		t.Errorf("with dora deactivated the list is %v, want her bot and not her", got)
	}
	site.rpc(casey, "stoop.instance.v1.InstanceService/SetUserActive", map[string]any{"userId": bot, "active": false}).expect(t, "ok")
	if slices.Contains(listed(), bot) {
		t.Error("the deactivated bot is still listed")
	}
}
