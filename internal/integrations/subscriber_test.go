package integrations

import (
	"context"
	"encoding/json"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"google.golang.org/protobuf/encoding/protojson"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	integrationsv1 "github.com/getstoop/stoop/gen/stoop/integrations/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// The channel log's seq on the realtime events changes nothing a hook
// receives: message.updated is still the message as protojson, and
// message.deleted is still the two ids (docs/architecture/integrations.md).
func TestTranslatedMessagePayloadsIgnoreTheEventSeq(t *testing.T) {
	fixture := setup(t)
	updated := &chatv1.Message{Id: uuid.NewString(), ChannelId: fixture.channel, SpaceId: fixture.space, Content: "edited", Seq: 7}
	out, ok := fixture.svc.translate(context.Background(), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: updated},
	}))
	if !ok || out.Type != EventMessageUpdated {
		t.Fatalf("message.updated not translated: %v %+v", ok, out)
	}
	want, err := protojson.MarshalOptions{UseProtoNames: true}.Marshal(updated)
	if err != nil {
		t.Fatal(err)
	}
	if string(out.Data) != string(want) {
		t.Errorf("message.updated data = %s, want the message as protojson %s", out.Data, want)
	}

	messageID := uuid.NewString()
	out, ok = fixture.svc.translate(context.Background(), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageDeleted{MessageDeleted: &realtimev1.MessageDeleted{
			MessageId: messageID, ChannelId: fixture.channel, SpaceId: fixture.space, ThreadRootId: uuid.NewString(), Seq: 9,
		}},
	}))
	if !ok || out.Type != EventMessageDeleted {
		t.Fatalf("message.deleted not translated: %v %+v", ok, out)
	}
	var data map[string]any
	if err := json.Unmarshal(out.Data, &data); err != nil {
		t.Fatal(err)
	}
	if len(data) != 2 || data["channel_id"] != fixture.channel || data["message_id"] != messageID {
		t.Errorf("message.deleted data = %s, want exactly channel_id and message_id", out.Data)
	}
}

// A system message is not something a person wrote: hooks get neither its
// message.created nor a message.updated for it, while a message someone
// wrote still goes out.
func TestSystemMessagesAreNotDelivered(t *testing.T) {
	fixture := setup(t)
	system := &chatv1.Message{Id: uuid.NewString(), ChannelId: fixture.channel, SpaceId: fixture.space, Quiet: true,
		Event: &chatv1.SystemEvent{Kind: &chatv1.SystemEvent_TopicChanged{TopicChanged: &chatv1.TopicChanged{Topic: "Friday nights"}}}}
	if out, ok := fixture.svc.translate(context.Background(), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageCreated{MessageCreated: system},
	})); ok {
		t.Errorf("a system message was translated as %s", out.Type)
	}
	if out, ok := fixture.svc.translate(context.Background(), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: system},
	})); ok {
		t.Errorf("a system message's update was translated as %s", out.Type)
	}
	// An event of a kind this server can't read is still a system message.
	system.Event = &chatv1.SystemEvent{}
	if _, ok := fixture.svc.translate(context.Background(), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageCreated{MessageCreated: system},
	})); ok {
		t.Error("a system message of an unknown kind was translated")
	}
	if out, ok := fixture.svc.translate(context.Background(), message(fixture.channel, fixture.space, "written")); !ok || out.Type != EventMessageCreated {
		t.Errorf("a written message: %v %+v, want message.created", ok, out)
	}
}

// A report of a message is between the reporter and the space's
// moderators: hooks never hear reports_changed.
func TestReportsChangedIsNotDelivered(t *testing.T) {
	fixture := setup(t)
	if out, ok := fixture.svc.translate(context.Background(), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ReportsChanged{ReportsChanged: &realtimev1.ReportsChanged{SpaceId: fixture.space}},
	})); ok {
		t.Errorf("reports_changed went to hooks as %+v", out)
	}
}

// A report of a person is between the reporter and the server's admins:
// hooks never hear user_reports_changed.
func TestUserReportsChangedIsNotDelivered(t *testing.T) {
	fixture := setup(t)
	if out, ok := fixture.svc.translate(context.Background(), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_UserReportsChanged{UserReportsChanged: &realtimev1.UserReportsChanged{}},
	})); ok {
		t.Errorf("user_reports_changed went to hooks as %+v", out)
	}
}

// spaceBot makes a bot and puts it in the fixture's space.
func (f *fixture) spaceBot(t *testing.T, username string) Bot {
	t.Helper()
	bot, err := f.bots.CreateBot(context.Background(), username, username, authctx.UserID(f.admin))
	if err != nil {
		t.Fatal(err)
	}
	if err := f.spaces.AddBotMember(context.Background(), f.space, bot.ID); err != nil {
		t.Fatal(err)
	}
	return bot
}

// mentionHook makes an outgoing hook that watches for mentions of the bot.
func (f *fixture) mentionHook(t *testing.T, url string, types []string, channel, botID string) *integrationsv1.OutgoingWebhook {
	t.Helper()
	res, err := f.svc.CreateOutgoing(f.admin, connect.NewRequest(&integrationsv1.CreateOutgoingRequest{
		SpaceId: f.space, ChannelId: channel, Name: "receiver", Url: url, EventTypes: types, MentionUserId: botID,
	}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Webhook
}

func personMention(userID string) string { return "<@u:" + userID + ":helper>" }

// message.mentioned is for a created message that names the hook's bot
// with a token of its own. Being told some other way (@channel, @here, a
// group), another bot's token, a token that is not whole, an edit and a
// system message are not that.
func TestMessageMentionedNeedsADirectMention(t *testing.T) {
	fixture, endpoint := outgoingFixture(t)
	bot, other := fixture.spaceBot(t, "helper"), fixture.spaceBot(t, "other")
	fixture.mentionHook(t, endpoint.srv.URL, []string{EventMessageMentioned}, "", bot.ID)
	created := func(message *chatv1.Message) *realtimev1.ServerEvent {
		message.Id, message.ChannelId, message.SpaceId = uuid.NewString(), fixture.channel, fixture.space
		return events.Stamp(&realtimev1.ServerEvent{Payload: &realtimev1.ServerEvent_MessageCreated{MessageCreated: message}})
	}
	both := []string{bot.ID, other.ID}
	for _, tc := range []struct {
		name  string
		event *realtimev1.ServerEvent
		fires bool
	}{
		{"a direct mention", created(&chatv1.Message{Content: "hey " + personMention(bot.ID) + " status?", MentionUserIds: []string{bot.ID}}), true},
		{"a direct mention beside @channel", created(&chatv1.Message{Content: "@channel and " + personMention(bot.ID), MentionUserIds: both, MentionsEntireChannel: true}), true},
		{"a direct mention after another's", created(&chatv1.Message{Content: personMention(other.ID) + personMention(bot.ID), MentionUserIds: both}), true},
		{"no mention", created(&chatv1.Message{Content: "status?"}), false},
		{"@channel", created(&chatv1.Message{Content: "@channel status?", MentionUserIds: both, MentionsEntireChannel: true}), false},
		{"a direct mention beside @here", created(&chatv1.Message{Content: "@here " + personMention(bot.ID), MentionUserIds: []string{other.ID}, MentionsHere: true}), true},
		{"its own token beside @here", created(&chatv1.Message{Content: "@here " + personMention(bot.ID), MentionsHere: true,
			Author: &chatv1.MessageAuthor{Id: bot.ID}}), false},
		{"@here", created(&chatv1.Message{Content: "@here status?", MentionUserIds: both, MentionsHere: true}), false},
		{"a group the bot is in", created(&chatv1.Message{Content: "<@g:" + uuid.NewString() + ":crew> status?", MentionUserIds: both}), false},
		{"another bot", created(&chatv1.Message{Content: personMention(other.ID) + " status?", MentionUserIds: []string{other.ID}}), false},
		{"a token that reached nobody", created(&chatv1.Message{Content: personMention(bot.ID)}), false},
		{"its handle as text", created(&chatv1.Message{Content: "@helper status?", MentionUserIds: both, MentionsEntireChannel: true}), false},
		{"a token cut short beside @channel", created(&chatv1.Message{Content: "@channel <@u:" + bot.ID + ":he>", MentionUserIds: both, MentionsEntireChannel: true}), false},
		{"a token never closed beside @channel", created(&chatv1.Message{Content: "@channel <@u:" + bot.ID + ":helper", MentionUserIds: both, MentionsEntireChannel: true}), false},
		{"a system message", created(&chatv1.Message{Content: personMention(bot.ID), MentionUserIds: []string{bot.ID},
			Event: &chatv1.SystemEvent{Kind: &chatv1.SystemEvent_TopicChanged{TopicChanged: &chatv1.TopicChanged{Topic: "Friday nights"}}}}), false},
		{"an edit", events.Stamp(&realtimev1.ServerEvent{Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: &chatv1.Message{
			Id: uuid.NewString(), ChannelId: fixture.channel, SpaceId: fixture.space, Content: personMention(bot.ID), MentionUserIds: []string{bot.ID}}}}), false},
	} {
		if out, ok := fixture.svc.translate(context.Background(), tc.event); ok {
			fixture.enqueue(t, out)
		}
		queued := fixture.jobs.pending()
		if tc.fires && queued == 1 {
			if job := fixture.jobs.pop(t); job.args.Event != EventMessageMentioned {
				t.Errorf("%s: delivered as %s", tc.name, job.args.Event)
			}
			continue
		}
		if queued != 0 || tc.fires {
			t.Errorf("%s: %d deliveries queued, fires = %v", tc.name, queued, tc.fires)
		}
		for fixture.jobs.pending() > 0 {
			fixture.jobs.pop(t)
		}
	}
}

// The hook's channel filter applies to message.mentioned as to any
// message event.
func TestMessageMentionedKeepsTheChannelFilter(t *testing.T) {
	fixture, endpoint := outgoingFixture(t)
	bot := fixture.spaceBot(t, "helper")
	elsewhere := uuid.NewString()
	if _, err := fixture.pool.Exec(context.Background(), `INSERT INTO channels (id, space_id, name, position) VALUES ($1, $2, 'alerts', 1)`, elsewhere, fixture.space); err != nil {
		t.Fatal(err)
	}
	fixture.spaces.channel[elsewhere] = fixture.space
	fixture.mentionHook(t, endpoint.srv.URL, []string{EventMessageMentioned}, elsewhere, bot.ID)
	for channelID, want := range map[string]int{fixture.channel: 0, elsewhere: 1} {
		out, ok := fixture.svc.translate(context.Background(), events.Stamp(&realtimev1.ServerEvent{Payload: &realtimev1.ServerEvent_MessageCreated{
			MessageCreated: &chatv1.Message{Id: uuid.NewString(), ChannelId: channelID, SpaceId: fixture.space,
				Content: personMention(bot.ID), MentionUserIds: []string{bot.ID}},
		}}))
		if !ok {
			t.Fatal("message not translated")
		}
		fixture.enqueue(t, out)
		if queued := fixture.jobs.pending(); queued != want {
			t.Errorf("channel %s: %d deliveries queued, want %d", channelID, queued, want)
		}
		for fixture.jobs.pending() > 0 {
			fixture.jobs.pop(t)
		}
	}
}
