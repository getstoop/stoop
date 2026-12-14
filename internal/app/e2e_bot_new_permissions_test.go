package app_test

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

// announce makes a channel an announcement channel, or an ordinary one.
func (h *harness) announce(admin, channelID string, on bool) {
	h.t.Helper()
	policy := "CHANNEL_POST_POLICY_EVERYONE"
	if on {
		policy = "CHANNEL_POST_POLICY_ADMINS"
	}
	h.rpc(admin, chatService+"UpdateChannel", map[string]any{"channelId": channelID, "postPolicy": policy}).expect(h.t, "ok")
}

// eventAt is a CreateEvent or UpdateEvent body for an event a day ahead.
func eventAt(fields map[string]any) map[string]any {
	starts := time.Now().Add(24 * time.Hour).UTC().Truncate(time.Minute)
	fields["title"] = "Movie night"
	fields["place"] = map[string]any{"address": "12 Porch Lane"}
	fields["startsAt"] = starts.Format(time.RFC3339)
	return fields
}

// A bot puts a row in an announcement channel only when its token
// carries messages.post_announcements, on every path that does: a
// message, an edit of its own, a poll and its closing, an event made,
// changed and cancelled, a reminder, a pin, a topic, and an upload.
// People do all of these as before: admins and the owner, with a session
// or a token that grants only posting; a member closes and cancels their
// own and posts nothing.
func TestE2EBotPostsInAnnouncementChannelsByItsToken(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, news := site.space(casey, "The Stoop")
	ada, dee := site.person("ada"), site.person("dee")
	for _, person := range []string{ada, dee} {
		site.join(person, site.invite(casey, stoop))
	}
	site.rpc(casey, chatService+"SetMemberRole", map[string]any{
		"spaceId": stoop, "userId": site.userID(dee), "role": "SPACE_ROLE_ADMIN",
	}).expect(t, "ok")
	herald := site.bot(casey, "herald")
	site.addBot(casey, herald, stoop)
	posts := site.botToken(casey, herald, stoop, "space.read", "messages.read", "messages.post", "channels.manage")
	announces := site.botToken(casey, herald, stoop, "space.read", "messages.read", "messages.post", "messages.post_announcements", "channels.manage")
	grantAlone := site.botToken(casey, herald, stoop, "space.read", "messages.read", "messages.post_announcements")
	// With channels.manage, so that a pin or a topic is refused for the
	// missing messages.post and not for the missing management.
	managesNoPost := site.botToken(casey, herald, stoop, "space.read", "messages.read", "messages.post_announcements", "channels.manage")

	// Made while the channel was ordinary, to be changed once it is not.
	mine := site.send(posts, news, "first draft").expect(t, "ok").str("message.id")
	card := site.rpc(posts, chatService+"CreateEvent", eventAt(map[string]any{"channelId": news})).expect(t, "ok").str("message.id")
	doomed := site.rpc(posts, chatService+"CreateEvent", eventAt(map[string]any{"channelId": news})).expect(t, "ok").str("message.id")
	question := site.rpc(posts, chatService+"CreatePoll", map[string]any{"channelId": news, "question": "Saturday?", "options": []string{"Yes", "No"}}).
		expect(t, "ok").str("message.id")
	// A member's own, and an admin's, for the people below.
	adaPoll := site.rpc(ada, chatService+"CreatePoll", map[string]any{"channelId": news, "question": "Sunday?", "options": []string{"Yes", "No"}}).
		expect(t, "ok").str("message.id")
	adaEvent := site.rpc(ada, chatService+"CreateEvent", eventAt(map[string]any{"channelId": news})).expect(t, "ok").str("message.id")
	adaMessage := site.send(ada, news, "before the change").expect(t, "ok").str("message.id")
	deeMessage := site.send(dee, news, "an admin's draft").expect(t, "ok").str("message.id")
	site.announce(casey, news, true)

	const refusal = "isn't allowed to post in announcement channels"
	paths := []struct {
		name string
		try  func(token string) reply
	}{
		{"message", func(token string) reply { return site.send(token, news, "the gate is open") }},
		{"edit", func(token string) reply {
			return site.rpc(token, chatService+"EditMessage", map[string]any{"messageId": mine, "content": "second draft"})
		}},
		{"poll", func(token string) reply {
			return site.rpc(token, chatService+"CreatePoll", map[string]any{"channelId": news, "question": "Friday?", "options": []string{"Yes", "No"}})
		}},
		{"event", func(token string) reply {
			return site.rpc(token, chatService+"CreateEvent", eventAt(map[string]any{"channelId": news}))
		}},
		{"event change", func(token string) reply {
			return site.rpc(token, chatService+"UpdateEvent", eventAt(map[string]any{"messageId": card}))
		}},
		{"reminder", func(token string) reply { return remindIn(site, token, news, "the gate opens", time.Hour) }},
		{"close poll", func(token string) reply {
			return site.rpc(token, chatService+"ClosePoll", map[string]any{"messageId": question})
		}},
		{"cancel event", func(token string) reply {
			return site.rpc(token, chatService+"CancelEvent", map[string]any{"messageId": doomed})
		}},
		{"pin", func(token string) reply {
			return site.rpc(token, chatService+"SetMessagePinned", map[string]any{"messageId": mine, "pinned": true})
		}},
		{"topic", func(token string) reply {
			return site.rpc(token, chatService+"UpdateChannel", map[string]any{"channelId": news, "topic": "the gate " + token[len(token)-4:]})
		}},
	}
	for _, path := range paths {
		path.try(posts).expect(t, "permission_denied", refusal)
		path.try(grantAlone).expect(t, "permission_denied")
		path.try(managesNoPost).expect(t, "permission_denied", "isn't allowed to post messages")
		if r := path.try(announces); r.code() != "ok" {
			t.Errorf("%s with the grant: %s", path.name, r.raw)
		}
	}
	if r := site.upload(posts, news, "note.txt", "hello").expectStatus(t, http.StatusForbidden); !strings.Contains(r.raw, refusal) {
		t.Errorf("an upload without the grant was refused for another reason: %s", r.raw)
	}
	site.upload(grantAlone, news, "note.txt", "hello").expectStatus(t, http.StatusForbidden)
	site.upload(announces, news, "note.txt", "hello").expectStatus(t, http.StatusCreated)

	// People: as before.
	site.send(casey, news, "from the owner").expect(t, "ok")
	site.send(dee, news, "from an admin").expect(t, "ok")
	site.send(site.pat(dee, "messages.post"), news, "from an admin's token").expect(t, "ok")
	site.send(ada, news, "from a member").expect(t, "permission_denied", "only admins can post")
	site.send(site.pat(ada, "messages.post"), news, "from a member's token").expect(t, "permission_denied", "only admins can post")
	site.upload(ada, news, "note.txt", "hello").expectStatus(t, http.StatusForbidden)
	remindIn(site, dee, news, "from an admin", time.Hour).expect(t, "ok")
	site.rpc(dee, chatService+"EditMessage", map[string]any{"messageId": deeMessage, "content": "an admin's edit"}).expect(t, "ok")
	site.rpc(dee, chatService+"CreatePoll", map[string]any{"channelId": news, "question": "Monday?", "options": []string{"Yes", "No"}}).expect(t, "ok")
	site.rpc(dee, chatService+"CreateEvent", eventAt(map[string]any{"channelId": news})).expect(t, "ok")
	site.rpc(dee, chatService+"SetMessagePinned", map[string]any{"messageId": deeMessage, "pinned": true}).expect(t, "ok")
	site.rpc(dee, chatService+"UpdateChannel", map[string]any{"channelId": news, "topic": "from an admin"}).expect(t, "ok")
	site.rpc(ada, chatService+"EditMessage", map[string]any{"messageId": adaMessage, "content": "after"}).expect(t, "permission_denied", "only admins can post")
	site.rpc(ada, chatService+"CreatePoll", map[string]any{"channelId": news, "question": "Tuesday?", "options": []string{"Yes", "No"}}).
		expect(t, "permission_denied", "only admins can post")
	site.rpc(ada, chatService+"CreateEvent", eventAt(map[string]any{"channelId": news})).expect(t, "permission_denied", "only admins can post")
	site.rpc(ada, chatService+"ClosePoll", map[string]any{"messageId": adaPoll}).expect(t, "ok")
	site.rpc(ada, chatService+"CancelEvent", map[string]any{"messageId": adaEvent}).expect(t, "ok")
	// A personal token is never given the bots' permissions.
	for _, action := range []string{"messages.post_announcements", "messages.report"} {
		site.rpc(casey, "stoop.auth.v1.AuthService/CreatePersonalToken", map[string]any{
			"name": "script", "permissions": perms([]string{action}), "expiresInDays": 30,
		}).expect(t, "invalid_argument")
	}

	// An ordinary channel again: the grant is not needed.
	site.announce(casey, news, false)
	site.send(posts, news, "back to normal").expect(t, "ok")
}

// A bot files a message report only with messages.report, and is still
// never told of reports as a moderator. A person reports what they can
// read, with a session or a token that only reads.
func TestE2EBotReportsByItsToken(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	ada, bea := site.person("ada"), site.person("bea")
	for _, person := range []string{ada, bea} {
		site.join(person, site.invite(casey, stoop))
	}
	warden := site.bot(casey, "warden")
	site.addBot(casey, warden, stoop)
	byBea := site.send(bea, general, "buy my coins").expect(t, "ok").str("message.id")

	reads := site.botToken(casey, warden, stoop, "space.read", "messages.read")
	site.reportMessage(reads, byBea).expect(t, "permission_denied", "isn't allowed to report messages")
	// The procedure asks for reading first, as it does of everyone.
	site.reportMessage(site.botToken(casey, warden, stoop, "messages.report"), byBea).expect(t, "permission_denied")
	site.reportMessage(site.botToken(casey, warden, stoop, "space.read", "messages.read", "messages.report"), byBea).expect(t, "ok")

	site.reportMessage(ada, byBea).expect(t, "ok")
	site.reportMessage(site.pat(ada, "messages.read"), byBea).expect(t, "ok")

	// The bot is never a moderator: it lists nothing without
	// messages.moderate and is sent no report items.
	site.rpc(site.botToken(casey, warden, stoop, "space.read", "messages.read", "messages.report"),
		chatService+"ListMessageReports", map[string]any{"spaceId": stoop}).expect(t, "permission_denied")
	if open := site.reports(casey, stoop, false); len(open) != 1 {
		t.Errorf("open cases = %d, want 1", len(open))
	}
	// A member's my_permissions names neither of the bots' permissions.
	for _, space := range site.rpc(ada, chatService+"ListSpaces", map[string]any{}).expect(t, "ok").list("spaces") {
		object, _ := space.(map[string]any)
		list, _ := object["myPermissions"].([]any)
		for _, held := range list {
			if held == "PERMISSION_MESSAGES_REPORT" || held == "PERMISSION_MESSAGES_POST_ANNOUNCEMENTS" {
				t.Errorf("a member's permissions name %v", held)
			}
		}
	}
}

// An incoming webhook into an announcement channel posts only with its
// option, which create and update set and the webhook returns. A channel
// that becomes an announcement channel stops the webhooks into it that
// lack the option until an admin ticks it, and the channel's change
// itself goes through.
func TestE2EWebhookAnnouncementOption(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	news := site.rpc(casey, chatService+"CreateChannel", map[string]any{
		"spaceId": stoop, "name": "news", "postPolicy": "CHANNEL_POST_POLICY_ADMINS",
	}).expect(t, "ok").str("channel.id")
	uptime := site.bot(casey, "uptime")
	site.addBot(casey, uptime, stoop)
	absolute := func(url string) string {
		if strings.HasPrefix(url, "/") {
			return site.srv.URL + url
		}
		return url
	}
	create := func(channelID, name string, announce bool) (string, string, reply) {
		made := site.rpc(casey, integrationService+"CreateIncoming", map[string]any{
			"channelId": channelID, "name": name, "botUserId": uptime, "postAnnouncements": announce,
		}).expect(t, "ok")
		return made.str("webhook.id"), absolute(made.str("url")), made
	}
	hasGrant := func(hook map[string]any, grant string) bool {
		list, _ := hook["permissions"].([]any)
		for _, held := range list {
			if held == grant {
				return true
			}
		}
		return false
	}
	const grant = "PERMISSION_MESSAGES_POST_ANNOUNCEMENTS"

	quietID, quiet, made := create(news, "quiet", false)
	if webhook, _ := made.body["webhook"].(map[string]any); hasGrant(webhook, grant) {
		t.Errorf("a hook made without the option carries it: %v", webhook)
	}
	_, loud, made := create(news, "loud", true)
	if webhook, _ := made.body["webhook"].(map[string]any); !hasGrant(webhook, grant) {
		t.Errorf("a hook made with the option lacks it: %v", webhook)
	}
	if r := site.post(quiet, "text/plain", "down").expectStatus(t, http.StatusForbidden); !strings.Contains(r.raw, "isn't allowed to post in announcement channels") {
		t.Errorf("the hook was refused for another reason: %s", r.raw)
	}
	site.post(loud, "text/plain", "up").expectStatus(t, http.StatusOK)

	// Update sets each option and leaves the other as it was.
	site.rpc(casey, integrationService+"UpdateIncoming", map[string]any{"id": quietID, "notifyEntireChannel": true}).expect(t, "ok")
	updated := site.rpc(casey, integrationService+"UpdateIncoming", map[string]any{"id": quietID, "postAnnouncements": true}).expect(t, "ok")
	if webhook, _ := updated.body["webhook"].(map[string]any); !hasGrant(webhook, grant) || !hasGrant(webhook, "PERMISSION_MESSAGES_NOTIFY_ENTIRE_CHANNEL") {
		t.Errorf("after both options the hook carries %v", webhook["permissions"])
	}
	site.post(quiet, "text/plain", "down").expectStatus(t, http.StatusOK)
	updated = site.rpc(casey, integrationService+"UpdateIncoming", map[string]any{"id": quietID, "notifyEntireChannel": false}).expect(t, "ok")
	if webhook, _ := updated.body["webhook"].(map[string]any); !hasGrant(webhook, grant) || hasGrant(webhook, "PERMISSION_MESSAGES_NOTIFY_ENTIRE_CHANNEL") {
		t.Errorf("turning @channel off left the hook with %v", webhook["permissions"])
	}

	// A hook into an ordinary channel, which then becomes an
	// announcement channel: the change goes through and the hook stops
	// until its option is ticked. The list says which hook lacks it.
	generalID, alerts, _ := create(general, "alerts", false)
	site.post(alerts, "text/plain", "disk is full").expectStatus(t, http.StatusOK)
	site.announce(casey, general, true)
	site.post(alerts, "text/plain", "disk is full").expectStatus(t, http.StatusForbidden)
	for _, hook := range site.rpc(casey, integrationService+"ListWebhooks", map[string]any{"spaceId": stoop}).expect(t, "ok").list("incoming") {
		object, _ := hook.(map[string]any)
		if object["id"] == generalID && (object["channelId"] != general || hasGrant(object, grant)) {
			t.Errorf("the list shows the stopped hook as %v", object)
		}
	}
	site.rpc(casey, integrationService+"UpdateIncoming", map[string]any{"id": generalID, "postAnnouncements": true}).expect(t, "ok")
	site.post(alerts, "text/plain", "disk is full").expectStatus(t, http.StatusOK)
}

// A bot's reminder is checked against the token that set it, when it is
// due: delivered while that token still carries what the post needs and
// the bot runs; dropped once the token is revoked or replaced, the
// channel has become an announcement channel it may not post in, or the
// bot is stopped. @channel in it notifies by the token as it reads then.
// A person's reminder keeps the flag recorded when it was set.
func TestE2EBotRemindersAnswerToTheirToken(t *testing.T) {
	site, pool := remindersHarness(t)
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	news := site.rpc(casey, chatService+"CreateChannel", map[string]any{"spaceId": stoop, "name": "news"}).expect(t, "ok").str("channel.id")
	ada := site.person("ada")
	site.join(ada, site.invite(casey, stoop))
	// A second server admin makes the bot that is stopped later.
	site.rpc(casey, instanceService+"SetUserRole", map[string]any{"userId": site.userID(ada), "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")
	keeper := site.bot(casey, "keeper")
	site.addBot(casey, keeper, stoop)
	orphan := site.bot(ada, "orphan")
	site.addBot(ada, orphan, stoop)

	mint := func(admin, bot string, permissions ...string) (id, secret string) {
		made := site.mintBotToken(admin, bot, stoop, append([]string{"space.read", "messages.read"}, permissions...)...).expect(t, "ok")
		return made.str("token.id"), made.str("secret")
	}
	revoke := func(tokenID string) {
		site.rpc(casey, integrationService+"RevokeBotToken", map[string]any{"tokenId": tokenID}).expect(t, "ok")
	}
	waiting := func(text string) int {
		t.Helper()
		var count int
		if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM reminders WHERE content = $1`, text).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}

	_, plain := mint(casey, keeper, "messages.post")
	_, loud := mint(casey, keeper, "messages.post", "messages.notify_entire_channel")
	_, herald := mint(casey, keeper, "messages.post", "messages.post_announcements")
	revokedID, revoked := mint(casey, keeper, "messages.post")
	replacedID, replaced := mint(casey, keeper, "messages.post")
	_, stopped := mint(ada, orphan, "messages.post")

	remindIn(site, plain, general, "delivered as set", time.Hour).expect(t, "ok")
	remindIn(site, herald, news, "into an announcement channel", time.Hour).expect(t, "ok")
	remindIn(site, plain, news, "before news became announcements", time.Hour).expect(t, "ok")
	remindIn(site, revoked, general, "from a revoked token", time.Hour).expect(t, "ok")
	remindIn(site, replaced, general, "from a replaced token", time.Hour).expect(t, "ok")
	remindIn(site, stopped, general, "from a stopped bot", time.Hour).expect(t, "ok")
	// @channel: the token's grant as it reads at delivery, not when set.
	remindIn(site, loud, general, "@channel loud, then not", time.Hour).expect(t, "ok")
	remindIn(site, plain, general, "@channel quiet, then not", time.Hour).expect(t, "ok")
	// A person's: the flag recorded when it was set.
	remindIn(site, casey, general, "@channel from casey", time.Hour).expect(t, "ok")
	remindIn(site, site.pat(casey, "messages.post"), general, "@channel from casey's token", time.Hour).expect(t, "ok")

	// A bot's reminder with no token recorded, as one set before tokens
	// were recorded would be.
	if _, err := pool.Exec(context.Background(), `INSERT INTO reminders (id, channel_id, user_id, content, remind_at)
		VALUES (gen_random_uuid(), $1, $2, 'no token recorded', now() + interval '1 hour')`, general, keeper); err != nil {
		t.Fatal(err)
	}

	revoke(revokedID)
	if waiting("from a revoked token") != 0 {
		t.Error("revoking the token left its reminder waiting")
	}
	mint(casey, keeper, "messages.post")
	revoke(replacedID)
	if waiting("from a replaced token") != 0 {
		t.Error("replacing the token left the old one's reminder waiting")
	}
	site.announce(casey, news, true)
	site.rpc(casey, instanceService+"SetUserActive", map[string]any{"userId": site.userID(ada), "active": false}).expect(t, "ok")
	ctx := context.Background()
	// A bot token's grant never changes through the API; here it does,
	// to show which reading of it delivery goes by.
	for text, grants := range map[string]string{
		"@channel loud, then not":  "{space.read,messages.read,messages.post}",
		"@channel quiet, then not": "{space.read,messages.read,messages.post,messages.notify_entire_channel}",
	} {
		tag, err := pool.Exec(ctx, `UPDATE credentials SET grants = $1
			WHERE id = (SELECT credential_id FROM reminders WHERE content = $2)`, grants, text)
		if err != nil || tag.RowsAffected() != 1 {
			t.Fatalf("change the grant behind %q: %v, %d rows", text, err, tag.RowsAffected())
		}
	}

	ran := deliverRemindersNow(t, site, pool, casey)
	counters, _ := ran["counters"].(map[string]any)
	if counters["reminders_delivered"] != "6" || counters["reminders_dropped"] != "3" {
		t.Errorf("the run's counters = %v, want six delivered and three dropped", counters)
	}
	posted := map[string]map[string]any{}
	for _, channel := range []string{general, news} {
		for _, row := range site.messages(casey, channel) {
			content, _ := row["content"].(string)
			posted[content] = row
		}
	}
	for _, text := range []string{"delivered as set", "into an announcement channel"} {
		if posted[text] == nil {
			t.Errorf("%q was not delivered", text)
		}
	}
	for _, text := range []string{"before news became announcements", "from a revoked token", "from a replaced token", "from a stopped bot", "no token recorded"} {
		if posted[text] != nil {
			t.Errorf("%q was delivered", text)
		}
	}
	for text, want := range map[string]bool{
		"@channel loud, then not":     false,
		"@channel quiet, then not":    true,
		"@channel from casey":         true,
		"@channel from casey's token": false,
	} {
		row := posted[text]
		if row == nil {
			t.Errorf("%q was not delivered", text)
			continue
		}
		if got := row["mentionsEntireChannel"] == true; got != want {
			t.Errorf("%q addresses the channel %v, want %v", text, got, want)
		}
	}
}

// An event a bot made posts its start line only while the token that
// made it, or last changed it, could post it then: the line is not
// posted, and nobody is told, once that token is revoked or replaced,
// the bot is deactivated or stopped, or the channel has become an
// announcement channel the token may not post in. The card stays. A
// person's event starts as before.
func TestE2EBotEventStartLinesAnswerToTheirToken(t *testing.T) {
	site, pool := remindersHarness(t)
	ctx := context.Background()
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	news := site.rpc(casey, chatService+"CreateChannel", map[string]any{"spaceId": stoop, "name": "news"}).expect(t, "ok").str("channel.id")
	ada, bea := site.person("ada"), site.person("bea")
	for _, person := range []string{ada, bea} {
		site.join(person, site.invite(casey, stoop))
	}
	site.rpc(casey, instanceService+"SetUserRole", map[string]any{"userId": site.userID(ada), "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")
	bot := func(admin, name string) string {
		made := site.bot(admin, name)
		site.addBot(admin, made, stoop)
		return made
	}
	keeper, orphan, doomed := bot(casey, "keeper"), bot(ada, "orphan"), bot(casey, "doomed")
	mint := func(admin, holder string, permissions ...string) (id, secret string) {
		made := site.mintBotToken(admin, holder, stoop, append([]string{"space.read", "messages.read"}, permissions...)...).expect(t, "ok")
		return made.str("token.id"), made.str("secret")
	}
	revoke := func(tokenID string) {
		site.rpc(casey, integrationService+"RevokeBotToken", map[string]any{"tokenId": tokenID}).expect(t, "ok")
	}
	plan := func(token, channelID, title string) string {
		fields := eventAt(map[string]any{"channelId": channelID})
		fields["title"] = title
		card := site.rpc(token, chatService+"CreateEvent", fields).expect(t, "ok").str("message.id")
		site.rpc(bea, chatService+"SetEventResponse", map[string]any{"messageId": card, "response": "EVENT_RESPONSE_GOING"}).expect(t, "ok")
		return card
	}

	_, steady := mint(casey, keeper, "messages.post")
	revokedID, revoked := mint(casey, keeper, "messages.post")
	replacedID, replaced := mint(casey, keeper, "messages.post")
	firstID, first := mint(casey, keeper, "messages.post")
	_, second := mint(casey, keeper, "messages.post")
	_, newsToken := mint(casey, keeper, "messages.post")
	_, orphanToken := mint(ada, orphan, "messages.post")
	_, doomedToken := mint(casey, doomed, "messages.post")

	// Each title, and whether its start line should be posted.
	starts := map[string]bool{
		"Starts as made":               true,
		"A person's":                   true,
		"Its token revoked":            false,
		"Its token replaced":           false,
		"Into an announcement channel": false,
		"Its creator deactivated":      false,
		"Its bot deactivated":          false,
		"Changed with another token":   true,
	}
	plan(steady, general, "Starts as made")
	plan(bea, general, "A person's")
	plan(revoked, general, "Its token revoked")
	plan(replaced, general, "Its token replaced")
	plan(newsToken, news, "Into an announcement channel")
	plan(orphanToken, general, "Its creator deactivated")
	plan(doomedToken, general, "Its bot deactivated")
	// Changed with a second token: the line answers to that one.
	changed := plan(first, general, "Changed with another token")
	fields := eventAt(map[string]any{"messageId": changed})
	fields["title"] = "Changed with another token"
	fields["details"] = "bring a chair"
	site.rpc(second, chatService+"UpdateEvent", fields).expect(t, "ok")

	revoke(revokedID)
	mint(casey, keeper, "messages.post")
	revoke(replacedID)
	revoke(firstID)
	site.announce(casey, news, true)
	site.rpc(casey, instanceService+"SetUserActive", map[string]any{"userId": site.userID(ada), "active": false}).expect(t, "ok")
	site.rpc(casey, integrationService+"DeactivateBot", map[string]any{"id": doomed}).expect(t, "ok")

	if _, err := pool.Exec(ctx, `UPDATE scheduled_events
		SET starts_at = date_trunc('minute', now()) - interval '1 minute'
		WHERE started_at IS NULL AND cancelled_at IS NULL`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE job_schedules SET next_due = now() WHERE kind = 'deliver_event_starts'`); err != nil {
		t.Fatal(err)
	}
	ran := site.awaitJobOutcome(casey, "deliver_event_starts", "JOB_OUTCOME_SUCCEEDED", 15*time.Second)
	if counters, _ := ran["counters"].(map[string]any); counters["event_starts_delivered"] != "3" || counters["event_starts_skipped"] != "5" {
		t.Errorf("the run's counters = %v, want three delivered and five skipped", counters)
	}

	lines, cards := map[string]bool{}, map[string]bool{}
	for _, channel := range []string{general, news} {
		for _, row := range site.messages(casey, channel) {
			event, _ := row["event"].(map[string]any)
			if started, _ := event["eventStarted"].(map[string]any); started != nil {
				lines[fmt.Sprint(started["title"])] = true
			}
			if event["scheduledEvent"] != nil {
				cards[fmt.Sprint(row["content"])] = true
			}
		}
	}
	for title, want := range starts {
		if lines[title] != want {
			t.Errorf("%q has a start line %v, want %v", title, lines[title], want)
		}
		if !cards[title] {
			t.Errorf("%q lost its card", title)
		}
	}
	// bea is told of the three lines posted and nothing else.
	items := site.rpc(bea, chatService+"ListActivity", map[string]any{}).expect(t, "ok").list("items")
	if len(items) != 3 {
		t.Errorf("bea's activity = %v, want the three start lines", items)
	}
}
