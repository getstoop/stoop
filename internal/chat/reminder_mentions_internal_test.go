package chat

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// A reminder's mentions (docs/architecture/messaging.md → Reminders):
// its tokens wait as sent and are checked when it is delivered, as a
// sent message's are, under the identity of the person who set it. Who
// is told follows a message's rules, but for the author, who is not
// left out.

// naming is a person token for person carrying a handle that is not
// theirs, as a token saved before a rename would.
func naming(person context.Context) string {
	return "<@u:" + authctx.UserID(person) + ":someone>"
}

// named is the token delivery stores for person: their current handle.
func named(person context.Context, handle string) string {
	return "<@u:" + authctx.UserID(person) + ":" + handle + ">"
}

// delivered runs one delivery and returns the one reminder it posted in
// channelID, as reader is sent it.
func (f *systemRows) delivered(channelID string) *chatv1.Message {
	f.t.Helper()
	if report := f.deliver(later()); report != (ReminderReport{Delivered: 1}) {
		f.t.Fatalf("delivery: %s, want one delivered", describe(report))
	}
	rows := f.reminderRows(channelID)
	if len(rows) != 1 {
		f.t.Fatalf("%d reminder rows, want one", len(rows))
	}
	return f.load(rows[0].id)
}

// itemsAbout are a reader's activity items of kind, each about message.
func (f *systemRows) itemsAbout(reader context.Context, messageID string, kind chatv1.ActivityKind) []*chatv1.ActivityItem {
	f.t.Helper()
	var items []*chatv1.ActivityItem
	for _, item := range f.activity(reader) {
		if item.MessageId == messageID && item.Kind == kind {
			items = append(items, item)
		}
	}
	return items
}

// sortedIDs are the people's ids in order, to compare with a sorted
// mention list.
func sortedIDs(people ...context.Context) []string {
	return sorted(ids(people...))
}

func sorted(values []string) []string {
	out := slices.Clone(values)
	slices.Sort(out)
	return out
}

// The tokens wait as they were sent. Delivered in a channel, a person
// token is stored under the person's current handle, the row carries
// its mention as a message's does, and that person alone is alerted:
// one mention item previewed with the name and the markup as typed,
// counted on the channel's badge and live on their own topic. Everyone
// else has the unread row and nothing more.
func TestReminderMentionAlertsThePerson(t *testing.T) {
	fixture := newSystemRows(t)
	text := "Ask " + naming(fixture.bea) + " about *Friday*"
	fixture.remind(fixture.ada, "", text, time.Hour)
	var waiting string
	if err := fixture.pool.QueryRow(context.Background(), `SELECT content FROM reminders`).Scan(&waiting); err != nil || waiting != text {
		t.Fatalf("waiting text = %q, %v; want it as sent", waiting, err)
	}
	space := fixture.subscribeSpace()
	bea := fixture.subscribeUser(fixture.bea)

	posted := fixture.delivered(fixture.channel.ID)
	if want := "Ask " + named(fixture.bea, "bea") + " about *Friday*"; posted.Content != want {
		t.Errorf("content = %q, want %q", posted.Content, want)
	}
	if !slices.Equal(posted.MentionUserIds, sortedIDs(fixture.bea)) || posted.MentionsEntireChannel || posted.MentionsHere {
		t.Errorf("row = %v, want bea alone mentioned", posted)
	}
	listed := fixture.listed(fixture.cat)
	if last := listed[len(listed)-1]; !proto.Equal(last, posted) {
		t.Errorf("listed row = %v, want it as loaded: %v", last, posted)
	}
	if heard := everyEvent(space); len(heard) != 1 || !proto.Equal(heard[0].GetMessageCreated(), posted) {
		t.Errorf("the space heard %v, want one message_created of the row as listed", heard)
	}

	want := "Reminder: Ask @bea about *Friday*"
	items := fixture.activity(fixture.bea)
	if len(items) != 1 || items[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_MENTION || items[0].MessageId != posted.Id ||
		items[0].Preview != want || items[0].Actor.GetId() != authctx.UserID(fixture.ada) || items[0].ReadAt != nil {
		t.Fatalf("bea's activity = %v, want one unread mention by ada previewed %q", items, want)
	}
	if pending, err := fixture.svc.PendingActivity(context.Background(), authctx.UserID(fixture.bea), items[0].Id); err != nil || pending.GetPreview() != want {
		t.Errorf("pending activity = %v, %v; want it previewed %q", pending, err, want)
	}
	var alerted int
	for _, event := range everyEvent(bea) {
		if item := event.GetActivityItemCreated().GetItem(); item.GetPreview() == want && item.GetKind() == chatv1.ActivityKind_ACTIVITY_KIND_MENTION {
			alerted++
		}
	}
	if alerted != 1 {
		t.Errorf("bea heard %d mention alerts live, want one", alerted)
	}
	if state := fixture.state(fixture.bea); state.channelAlerts != 1 || state.spaceAlerts != 1 || state.unread != 1 {
		t.Errorf("bea's state = %+v, want one unread and one alert", state)
	}
	for name, reader := range map[string]context.Context{"the person who set it": fixture.ada, "someone not named": fixture.cat} {
		if items := fixture.activity(reader); len(items) != 0 {
			t.Errorf("%s has activity: %v", name, items)
		}
		if state := fixture.state(reader); state.channelAlerts != 0 || state.unread != 1 {
			t.Errorf("%s: state = %+v, want one unread and no alert", name, state)
		}
	}

	// A preview follows a later rename, as a message's does.
	if _, err := fixture.pool.Exec(context.Background(), `UPDATE users SET username = 'beatrice' WHERE id = $1`, authctx.UserID(fixture.bea)); err != nil {
		t.Fatal(err)
	}
	if items := fixture.activity(fixture.bea); items[0].Preview != "Reminder: Ask @beatrice about *Friday*" {
		t.Errorf("preview after a rename = %q, want the current handle", items[0].Preview)
	}
}

// Someone who can no longer read the channel when the reminder is
// delivered is not mentioned: their token is stored as text and they
// are told nothing, whatever was true when it was set.
func TestReminderMentionOfSomeoneWhoLeft(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.remind(fixture.ada, "", "Ask "+naming(fixture.cat)+" and "+naming(fixture.bea), time.Hour)
	if _, err := fixture.svc.LeaveSpace(fixture.cat, connect.NewRequest(&chatv1.LeaveSpaceRequest{SpaceId: fixture.spaceID})); err != nil {
		t.Fatal(err)
	}
	posted := fixture.delivered(fixture.channel.ID)
	if want := "Ask @someone and " + named(fixture.bea, "bea"); posted.Content != want {
		t.Errorf("content = %q, want %q", posted.Content, want)
	}
	if !slices.Equal(posted.MentionUserIds, sortedIDs(fixture.bea)) {
		t.Errorf("mentioned = %v, want bea alone", posted.MentionUserIds)
	}
	if items := fixture.activity(fixture.cat); len(items) != 0 {
		t.Errorf("someone who left has activity: %v", items)
	}
	if got := len(fixture.itemsAbout(fixture.bea, posted.Id, chatv1.ActivityKind_ACTIVITY_KIND_MENTION)); got != 1 {
		t.Errorf("bea has %d mention items, want one", got)
	}
}

// A reminder that names the person who set it alerts them: a message's
// mentions leave its author out, and a reminder's do not, since they
// were not there to send it. The channel's badge counts it for them.
func TestReminderNamingItsSetterAlertsThem(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.remind(fixture.ada, "", naming(fixture.ada)+" water the plants", time.Hour)
	own := fixture.subscribeUser(fixture.ada)
	posted := fixture.delivered(fixture.channel.ID)
	if !slices.Equal(posted.MentionUserIds, sortedIDs(fixture.ada)) {
		t.Fatalf("mentioned = %v, want the person who set it", posted.MentionUserIds)
	}
	want := "Reminder: @ada water the plants"
	items := fixture.activity(fixture.ada)
	if len(items) != 1 || items[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_MENTION || items[0].MessageId != posted.Id || items[0].Preview != want {
		t.Fatalf("their activity = %v, want one mention previewed %q", items, want)
	}
	if pending, err := fixture.svc.PendingActivity(context.Background(), authctx.UserID(fixture.ada), items[0].Id); err != nil || pending.GetPreview() != want {
		t.Errorf("pending activity = %v, %v; want it previewed %q", pending, err, want)
	}
	var alerted int
	for _, event := range everyEvent(own) {
		if event.GetActivityItemCreated().GetItem().GetPreview() == want {
			alerted++
		}
	}
	if alerted != 1 {
		t.Errorf("they heard %d alerts live, want one", alerted)
	}
	if state := fixture.state(fixture.ada); state.channelAlerts != 1 || state.spaceAlerts != 1 {
		t.Errorf("their state = %+v, want the reminder counted as one alert", state)
	}
	if items := fixture.activity(fixture.bea); len(items) != 0 {
		t.Errorf("someone not named has activity: %v", items)
	}

	// A message of their own that somehow carries their mention still
	// does not count: only a reminder is the exception.
	fixture.markRead(fixture.ada, fixture.channel.ID)
	sent := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: naming(fixture.ada) + " note to self"})
	if len(sent.MentionUserIds) != 0 {
		t.Errorf("a message mentions its author: %v", sent.MentionUserIds)
	}
	if state := fixture.state(fixture.ada); state.channelAlerts != 0 {
		t.Errorf("their state after reading = %+v, want no alert", state)
	}
}

// @channel on a reminder is judged when it is delivered, for the person
// who set it: with the permission it reaches everyone who reads the
// channel, that person included; without it the word is text and nobody
// is told.
func TestReminderEntireChannel(t *testing.T) {
	t.Run("with the permission", func(t *testing.T) {
		fixture := newSystemRows(t)
		fixture.remind(fixture.ada, "", "@channel standup", time.Hour)
		posted := fixture.delivered(fixture.channel.ID)
		if !posted.MentionsEntireChannel || posted.MentionsHere || posted.Content != "@channel standup" ||
			!slices.Equal(sorted(posted.MentionUserIds), sortedIDs(fixture.ada, fixture.bea, fixture.cat)) {
			t.Fatalf("row = %v, want the whole channel mentioned, the person who set it included", posted)
		}
		for name, reader := range map[string]context.Context{"the person who set it": fixture.ada, "bea": fixture.bea, "cat": fixture.cat} {
			if got := len(fixture.itemsAbout(reader, posted.Id, chatv1.ActivityKind_ACTIVITY_KIND_MENTION)); got != 1 {
				t.Errorf("%s has %d mention items, want one", name, got)
			}
			if state := fixture.state(reader); state.channelAlerts != 1 {
				t.Errorf("%s: state = %+v, want one alert", name, state)
			}
		}
	})
	t.Run("without it", func(t *testing.T) {
		fixture := newSystemRows(t)
		fixture.remind(fixture.bea, "", "@channel standup", time.Hour)
		posted := fixture.delivered(fixture.channel.ID)
		if posted.MentionsEntireChannel || posted.MentionsHere || len(posted.MentionUserIds) != 0 || posted.Content != "@channel standup" {
			t.Fatalf("row = %v, want plain words and nobody mentioned", posted)
		}
		for name, reader := range map[string]context.Context{"ada": fixture.ada, "the person who set it": fixture.bea, "cat": fixture.cat} {
			if items := fixture.activity(reader); len(items) != 0 {
				t.Errorf("%s has activity: %v", name, items)
			}
		}
	})
	t.Run("the permission is the one held at delivery", func(t *testing.T) {
		fixture := newSystemRows(t)
		fixture.remind(fixture.bea, "", "@channel standup", time.Hour)
		if _, err := fixture.svc.SetMemberRole(fixture.ada, connect.NewRequest(&chatv1.SetMemberRoleRequest{
			SpaceId: fixture.spaceID, UserId: authctx.UserID(fixture.bea), Role: chatv1.SpaceRole_SPACE_ROLE_ADMIN,
		})); err != nil {
			t.Fatal(err)
		}
		if posted := fixture.delivered(fixture.channel.ID); !posted.MentionsEntireChannel || len(posted.MentionUserIds) != 3 {
			t.Errorf("row = %v, want the whole channel mentioned", posted)
		}
	})
}

// online is a presence port that says these people are connected.
type online []string

func (connected online) OnlineUserIDs(_ context.Context, userIDs []string) ([]string, error) {
	var out []string
	for _, id := range userIDs {
		if slices.Contains(connected, id) {
			out = append(out, id)
		}
	}
	return out, nil
}

// @here reaches whoever is online when the reminder is delivered, the
// person who set it among them.
func TestReminderHere(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.svc.UsePresence(online{authctx.UserID(fixture.ada), authctx.UserID(fixture.cat)})
	fixture.remind(fixture.ada, "", "@here standup", time.Hour)
	posted := fixture.delivered(fixture.channel.ID)
	if posted.MentionsEntireChannel || !posted.MentionsHere || !slices.Equal(sorted(posted.MentionUserIds), sortedIDs(fixture.ada, fixture.cat)) {
		t.Fatalf("row = %v, want those online mentioned", posted)
	}
	if items := fixture.activity(fixture.bea); len(items) != 0 {
		t.Errorf("someone offline has activity: %v", items)
	}
}

// A group token reaches the group's people, the person who set the
// reminder included when they are one of them.
func TestReminderMentionOfAGroup(t *testing.T) {
	fixture := newSystemRows(t)
	group, err := fixture.svc.CreateGroup(fixture.ada, connect.NewRequest(&chatv1.CreateGroupRequest{
		SpaceId: fixture.spaceID, Handle: "crew", Name: "Crew", UserIds: sortedIDs(fixture.ada, fixture.bea),
	}))
	if err != nil {
		t.Fatal(err)
	}
	fixture.remind(fixture.ada, "", "<@g:"+group.Msg.Group.Id+":oldname> dinner", time.Hour)
	posted := fixture.delivered(fixture.channel.ID)
	if want := "<@g:" + group.Msg.Group.Id + ":crew> dinner"; posted.Content != want ||
		!slices.Equal(sorted(posted.MentionUserIds), sortedIDs(fixture.ada, fixture.bea)) {
		t.Fatalf("row = %v, want the group kept under its handle and its two people mentioned", posted)
	}
	if got := fixture.activity(fixture.bea); len(got) != 1 || got[0].Preview != "Reminder: @crew dinner" {
		t.Errorf("bea's activity = %v, want one item previewed with the group's handle", got)
	}
	if items := fixture.activity(fixture.cat); len(items) != 0 {
		t.Errorf("someone outside the group has activity: %v", items)
	}
}

// In a conversation everyone is alerted once: someone the reminder
// names by a mention item, everyone else by the conversation's own.
// @channel there is plain text, as in a message, and a token naming
// someone outside it is text. The list's line reads the names.
func TestReminderMentionInAConversation(t *testing.T) {
	fixture := newSystemRows(t)
	outsider := fixture.joiner("dee")
	conversation := fixture.conversation(fixture.ada, fixture.bea, fixture.cat)
	fixture.remind(fixture.ada, conversation.ID, "@channel "+naming(fixture.bea)+" call "+naming(outsider), time.Hour)
	posted := fixture.delivered(conversation.ID)
	if want := "@channel " + named(fixture.bea, "bea") + " call @someone"; posted.Content != want {
		t.Errorf("content = %q, want %q", posted.Content, want)
	}
	if posted.MentionsEntireChannel || !slices.Equal(posted.MentionUserIds, sortedIDs(fixture.bea)) {
		t.Errorf("row = %v, want bea alone mentioned", posted)
	}
	want := "Reminder: @channel @bea call @someone"
	for name, tc := range map[string]struct {
		reader context.Context
		kind   chatv1.ActivityKind
	}{
		"the person it names":   {fixture.bea, chatv1.ActivityKind_ACTIVITY_KIND_MENTION},
		"someone else":          {fixture.cat, chatv1.ActivityKind_ACTIVITY_KIND_DM},
		"the person who set it": {fixture.ada, chatv1.ActivityKind_ACTIVITY_KIND_DM},
	} {
		items := fixture.activity(tc.reader)
		if len(items) != 1 || items[0].Kind != tc.kind || items[0].MessageId != posted.Id || items[0].Preview != want {
			t.Errorf("%s: activity = %v, want one item of kind %s previewed %q", name, items, tc.kind, want)
		}
		if line := fixture.listedConversation(tc.reader, conversation.ID).LastMessage.GetPreview(); line != want {
			t.Errorf("%s: the list's line = %q, want %q", name, line, want)
		}
	}
	if items := fixture.activity(outsider); len(items) != 0 {
		t.Errorf("someone outside the conversation has activity: %v", items)
	}

	// In their own notes, naming themselves is still one alert.
	notes := fixture.conversation(fixture.cat)
	fixture.remind(fixture.cat, notes.ID, naming(fixture.cat)+" stretch", time.Hour)
	stretch := fixture.delivered(notes.ID)
	var about []*chatv1.ActivityItem
	for _, item := range fixture.activity(fixture.cat) {
		if item.MessageId == stretch.Id {
			about = append(about, item)
		}
	}
	if len(about) != 1 || about[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_MENTION {
		t.Errorf("activity in their own notes = %v, want one mention item", about)
	}
}

// Someone who blocked the person who set the reminder, or muted the
// channel, is treated as for a message's mention: no item for a block,
// a muted item for a mute.
func TestReminderMentionRespectsBlocksAndMutes(t *testing.T) {
	fixture := newSystemRows(t)
	if _, err := fixture.pool.Exec(context.Background(),
		`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`, authctx.UserID(fixture.bea), authctx.UserID(fixture.ada)); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.SetChannelMuted(fixture.cat, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: fixture.channel.ID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.remind(fixture.ada, "", naming(fixture.bea)+" "+naming(fixture.cat)+" rent", time.Hour)
	posted := fixture.delivered(fixture.channel.ID)
	if items := fixture.activity(fixture.bea); len(items) != 0 {
		t.Errorf("someone who blocked the setter has activity: %v", items)
	}
	if state := fixture.state(fixture.bea); state.channelAlerts != 0 {
		t.Errorf("their state = %+v, want no alert", state)
	}
	items := fixture.itemsAbout(fixture.cat, posted.Id, chatv1.ActivityKind_ACTIVITY_KIND_MENTION)
	if len(items) != 1 || !items[0].Muted {
		t.Errorf("activity of someone who muted the channel = %v, want one muted item", items)
	}
	if state := fixture.state(fixture.cat); state.channelAlerts != 0 {
		t.Errorf("their state = %+v, want no alert in a muted channel", state)
	}
}

// A token the text shows as text is nobody's mention, and one that
// joins its surroundings into a new token once written as text is
// checked again, as a message's is.
func TestReminderTokenShownAsText(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.remind(fixture.ada, "", "Run `"+naming(fixture.bea)+"` today", time.Hour)
	posted := fixture.delivered(fixture.channel.ID)
	if posted.Content != "Run `@someone` today" || len(posted.MentionUserIds) != 0 {
		t.Errorf("row = %v, want the token in code as text and nobody mentioned", posted)
	}
	if items := fixture.activity(fixture.bea); len(items) != 0 {
		t.Errorf("activity for a token in code: %v", items)
	}
}

// The 200 limit counts each token as the @handle or #name people read,
// and the text stored with its tokens written out has a bound of its
// own.
func TestReminderLengthCountsTokensAsShown(t *testing.T) {
	fixture := newSystemRows(t)
	in := func(text string) error {
		_, err := fixture.svc.CreateReminder(fixture.ada, connect.NewRequest(remindRequest(fixture.channel.ID, text, time.Hour)))
		return err
	}
	// "@someone" is 8 of the 200.
	token := naming(fixture.bea)
	if err := in(token + strings.Repeat("é", 192)); err != nil {
		t.Errorf("200 read characters, one a token: %v", err)
	}
	if err := in(token + strings.Repeat("é", 193)); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "at most 200 characters") {
		t.Errorf("201 read characters: err = %v, want InvalidArgument naming the limit", err)
	}
	// Twenty-five tokens of 8 are 200 read and about 1,300 stored.
	if err := in(strings.Repeat(token, 25)); err != nil {
		t.Errorf("200 read characters, all tokens: %v", err)
	}
	if err := in(strings.Repeat(token, 26)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("208 read characters of tokens: err = %v, want InvalidArgument", err)
	}
	// A hundred links to a channel with a one-letter name read as 200
	// characters and are stored as 4,100: refused, as too long.
	link := "<#" + fixture.channel.ID + ":a>"
	if err := in(strings.Repeat(link, 97)); err != nil {
		t.Errorf("97 short links: %v", err)
	}
	if err := in(strings.Repeat(link, 100)); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "at most 200 characters") {
		t.Errorf("100 short links: err = %v, want InvalidArgument naming the limit", err)
	}
	// The other rules of the line still hold around a token.
	if err := in(token + "\nsecond line"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("a line break beside a token: err = %v, want InvalidArgument", err)
	}
	if got := fixture.waiting(); got != 3 {
		t.Errorf("%d reminders stored, want the 3 within the limits", got)
	}
}

// A channel link in a reminder is kept where a message would keep it,
// under the channel's current name, and tells nobody.
func TestReminderChannelLink(t *testing.T) {
	fixture := newSystemRows(t)
	other := fixture.textChannel("garden")
	fixture.remind(fixture.ada, "", "Post in <#"+other+":old-name>", time.Hour)
	posted := fixture.delivered(fixture.channel.ID)
	if want := "Post in <#" + other + ":garden>"; posted.Content != want || len(posted.MentionUserIds) != 0 {
		t.Errorf("row = %v, want the link kept as %q and nobody mentioned", posted, want)
	}
}

// withToken is person calling with a personal token that holds only
// these grants.
func withToken(person context.Context, grants ...authctx.Action) context.Context {
	identity, _ := authctx.From(person)
	identity.Credential = authctx.Credential{ID: "token", Kind: authctx.CredentialPersonalToken, Grants: grants}
	return authctx.WithIdentity(context.Background(), identity)
}

// The grant is judged when a reminder is set and the role when it is
// delivered. Set with a token that does not cover @channel and @here,
// the two are plain words at delivery whatever the text comes to read
// once its tokens are rewritten: a token that reads as the word, one
// that follows a kept mention or a kept channel link, or one that
// completes the word. The people the text names are still reached.
// Each of those texts set from a session addresses the whole channel,
// and so does a token with the grant. Nothing is refused.
func TestReminderEveryoneNeedsTheGrantWhenSet(t *testing.T) {
	fixture := newSystemRows(t)
	garden := fixture.textChannel("garden")
	const nobody = "00000000-0000-0000-0000-000000000001"
	bea := named(fixture.bea, "bea")
	texts := map[string]struct{ sent, delivered string }{
		"the word":                {"@channel standup", "@channel standup"},
		"a token that reads it":   {"<@u:" + nobody + ":channel> rent", "@channel rent"},
		"after a kept mention":    {naming(fixture.bea) + "<@u:" + nobody + ":channel> dinner", bea + "@channel dinner"},
		"after a kept link":       {"<#" + garden + ":old><@u:" + nobody + ":here> water", "<#" + garden + ":garden>@here water"},
		"a token completing it":   {naming(fixture.bea) + " <@u:" + nobody + ":cha>nnel", bea + " @channel"},
		"here, with a mention":    {"@here " + naming(fixture.bea) + " dice", "@here " + bea + " dice"},
		"the word in code":        {"Run `@channel` today", "Run `@channel` today"},
		"a mention and no word":   {naming(fixture.bea) + " call", bea + " call"},
		"a mention of the setter": {naming(fixture.ada) + " stretch", named(fixture.ada, "ada") + " stretch"},
	}
	fixture.svc.UsePresence(online{authctx.UserID(fixture.ada), authctx.UserID(fixture.bea), authctx.UserID(fixture.cat)})
	deliveredIn := func(channelID string) map[string]*chatv1.Message {
		t.Helper()
		if report, err := fixture.svc.DeliverReminders(context.Background(), later()); err != nil || report.Delivered != int64(len(texts)) {
			t.Fatalf("delivery: %s, %v; want %d delivered", describe(report), err, len(texts))
		}
		byContent := map[string]*chatv1.Message{}
		for _, row := range fixture.reminderRows(channelID) {
			message := fixture.load(row.id)
			byContent[message.Content] = message
		}
		return byContent
	}
	set := func(caller context.Context, channelID string) {
		t.Helper()
		for name, text := range texts {
			if _, err := fixture.svc.CreateReminder(caller, connect.NewRequest(remindRequest(channelID, text.sent, time.Hour))); err != nil {
				t.Fatalf("%s: %v", name, err)
			}
		}
	}

	// A token of the owner's that may post and nothing more. Its own
	// message carries the words as text.
	poster := withToken(fixture.ada, authctx.MessagesPost, authctx.DMsPost)
	if sent := fixture.send(poster, &chatv1.SendMessageRequest{Content: "@channel standup"}); sent.MentionsEntireChannel || len(sent.MentionUserIds) != 0 {
		t.Fatalf("a message by the token = %v, want plain words", sent)
	}
	set(poster, fixture.channel.ID)
	posted := deliveredIn(fixture.channel.ID)
	for name, text := range texts {
		message := posted[text.delivered]
		if message == nil {
			t.Errorf("%s: no row reads %q; rows: %v", name, text.delivered, posted)
			continue
		}
		var want []string
		if strings.Contains(text.delivered, bea) {
			want = sortedIDs(fixture.bea)
		}
		if strings.Contains(text.delivered, named(fixture.ada, "ada")) {
			want = sortedIDs(fixture.ada)
		}
		if message.MentionsEntireChannel || message.MentionsHere || !slices.Equal(sorted(message.MentionUserIds), want) {
			t.Errorf("%s by a token without the grant: row = %v, want no flag and %v mentioned", name, message, want)
		}
	}
	if items := fixture.activity(fixture.cat); len(items) != 0 {
		t.Errorf("someone no text names has activity: %v", items)
	}
	if got := len(fixture.activity(fixture.bea)); got != 4 {
		t.Errorf("bea has %d items, want one for each of the four texts that name her", got)
	}

	// The same texts from the owner's session, and from a token with
	// the grant, in a channel of their own each.
	for name, caller := range map[string]context.Context{
		"a session":              fixture.ada,
		"a token with the grant": withToken(fixture.ada, authctx.MessagesPost, authctx.MessagesNotifyEntireChannel),
	} {
		channelID := fixture.textChannel(strings.ReplaceAll(name, " ", "-"))
		set(caller, channelID)
		posted := deliveredIn(channelID)
		for what, text := range texts {
			message := posted[text.delivered]
			if message == nil {
				t.Errorf("%s, %s: no row reads %q", name, what, text.delivered)
				continue
			}
			uses := strings.Contains(text.delivered, "@channel") || strings.Contains(text.delivered, "@here")
			everyone := uses && !strings.Contains(text.delivered, "`")
			if (message.MentionsEntireChannel || message.MentionsHere) != everyone || (everyone && len(message.MentionUserIds) != 3) {
				t.Errorf("%s, %s: row = %v, want everyone addressed: %v", name, what, message, everyone)
			}
		}
	}
}

// A reminder that was waiting before the grant was recorded, or that an
// older server stored without it, has none: its @channel is words.
func TestReminderWithoutARecordedGrant(t *testing.T) {
	fixture := newSystemRows(t)
	if _, err := fixture.pool.Exec(context.Background(),
		`INSERT INTO reminders (id, channel_id, user_id, content, remind_at) VALUES (gen_random_uuid(), $1, $2, '@channel standup', now())`,
		fixture.channel.ID, authctx.UserID(fixture.ada)); err != nil {
		t.Fatal(err)
	}
	if posted := fixture.delivered(fixture.channel.ID); posted.MentionsEntireChannel || len(posted.MentionUserIds) != 0 {
		t.Errorf("row = %v, want plain words and nobody mentioned", posted)
	}
}
