package chat_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
)

// alertsFixture is a space with three people and its default channel,
// with readers for the counts the badges show.
type alertsFixture struct {
	t                *testing.T
	pool             *pgxpool.Pool
	svc              *chat.Service
	owner, bea, cass context.Context
	spaceID          string
	channelID        string
}

func newAlertsFixture(t *testing.T) *alertsFixture {
	t.Helper()
	pool, _, svc := newTestService(t)
	fixture := &alertsFixture{
		t: t, pool: pool, svc: svc,
		owner: newUser(t, pool, "ada", authctx.RoleMember),
		bea:   newUser(t, pool, "bea", authctx.RoleMember),
		cass:  newUser(t, pool, "cass", authctx.RoleMember),
	}
	sp, err := svc.CreateSpace(fixture.owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	fixture.spaceID, fixture.channelID = sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	inv, err := svc.CreateInvite(fixture.owner, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: fixture.spaceID}))
	if err != nil {
		t.Fatal(err)
	}
	for _, person := range []context.Context{fixture.bea, fixture.cass} {
		if _, err := svc.JoinSpace(person, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
			t.Fatal(err)
		}
	}
	return fixture
}

// send posts in the default channel unless the request names another.
func (f *alertsFixture) send(ctx context.Context, req *chatv1.SendMessageRequest) *chatv1.Message {
	f.t.Helper()
	if req.ChannelId == "" {
		req.ChannelId = f.channelID
	}
	res, err := f.svc.SendMessage(ctx, connect.NewRequest(req))
	if err != nil {
		f.t.Fatal(err)
	}
	return res.Msg.Message
}

// channelAlerts is a channel's alert_count as ctx lists it.
func (f *alertsFixture) channelAlerts(ctx context.Context, channelID string) int32 {
	f.t.Helper()
	res, err := f.svc.ListChannels(ctx, connect.NewRequest(&chatv1.ListChannelsRequest{SpaceId: f.spaceID}))
	if err != nil {
		f.t.Fatal(err)
	}
	for _, channel := range res.Msg.Channels {
		if channel.Id == channelID {
			return channel.AlertCount
		}
	}
	f.t.Fatalf("channel %s not listed", channelID)
	return 0
}

// spaceAlerts is the space's alert_count as ctx lists it.
func (f *alertsFixture) spaceAlerts(ctx context.Context) int32 {
	f.t.Helper()
	res, err := f.svc.ListSpaces(ctx, connect.NewRequest(&chatv1.ListSpacesRequest{}))
	if err != nil {
		f.t.Fatal(err)
	}
	for _, space := range res.Msg.Spaces {
		if space.Id == f.spaceID {
			return space.AlertCount
		}
	}
	f.t.Fatalf("space %s not listed", f.spaceID)
	return 0
}

// expect checks the default channel's and the space's counts for ctx.
func (f *alertsFixture) expect(ctx context.Context, who string, channel, space int32) {
	f.t.Helper()
	if got := f.channelAlerts(ctx, f.channelID); got != channel {
		f.t.Errorf("%s: channel alert_count = %d, want %d", who, got, channel)
	}
	if got := f.spaceAlerts(ctx); got != space {
		f.t.Errorf("%s: space alert_count = %d, want %d", who, got, space)
	}
}

func (f *alertsFixture) markChannelRead(ctx context.Context, messageID string) {
	f.t.Helper()
	if _, err := f.svc.MarkChannelRead(ctx, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: f.channelID, MessageId: messageID})); err != nil {
		f.t.Fatal(err)
	}
}

// A mention lights the channel and its space for the person mentioned;
// mentioning yourself lights nothing; @channel lights it for everyone
// else; and the author's own message, which moves their marker, clears
// what came before it.
func TestAlertCountsMentions(t *testing.T) {
	fixture := newAlertsFixture(t)
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " the gate is open"})
	fixture.expect(fixture.bea, "bea after a mention", 1, 1)
	fixture.expect(fixture.cass, "cass, not mentioned", 0, 0)
	fixture.expect(fixture.owner, "the author", 0, 0)

	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.owner) + " note to self"})
	fixture.expect(fixture.owner, "self-mention", 0, 0)

	// Only the owner or an admin can mention the channel.
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "@channel game night"})
	fixture.expect(fixture.bea, "bea after @channel", 2, 2)
	fixture.expect(fixture.cass, "cass after @channel", 1, 1)
	fixture.expect(fixture.owner, "owner after @channel", 0, 0)

	// Sending marks the channel read up to the new message.
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "on my way"})
	fixture.expect(fixture.bea, "bea after her own message", 0, 0)
	fixture.expect(fixture.cass, "cass after bea's message", 1, 1)
}

// A reply to your message counts; a reply to someone else's does not,
// and neither does replying to yourself.
func TestAlertCountsReplies(t *testing.T) {
	fixture := newAlertsFixture(t)
	beas := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "anyone around?"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "here", ReplyToMessageId: beas.Id})
	fixture.expect(fixture.bea, "bea, replied to", 1, 1)
	fixture.expect(fixture.cass, "cass, a bystander", 0, 0)
	fixture.expect(fixture.owner, "the replier", 0, 0)

	mine := fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: "me too"})
	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: "(and again)", ReplyToMessageId: mine.Id})
	// Cass's marker moved with her own messages; the reply to bea is older.
	fixture.expect(fixture.cass, "cass replying to herself", 0, 0)

	// A reply that also mentions the person it answers is one alert.
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " still here", ReplyToMessageId: beas.Id})
	fixture.expect(fixture.bea, "bea, replied to with a mention", 2, 2)
}

// Reading the channel clears it; reading up to an earlier message leaves
// what came after.
func TestAlertCountsFollowTheChannelMarker(t *testing.T) {
	fixture := newAlertsFixture(t)
	first := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " one"})
	second := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " two"})
	fixture.expect(fixture.bea, "two mentions", 2, 2)

	fixture.markChannelRead(fixture.bea, first.Id)
	fixture.expect(fixture.bea, "read up to the first", 1, 1)

	fixture.markChannelRead(fixture.bea, second.Id)
	fixture.expect(fixture.bea, "read to the end", 0, 0)

	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " three"})
	fixture.expect(fixture.bea, "a mention after the read", 1, 1)
	fixture.markChannelRead(fixture.bea, "")
	fixture.expect(fixture.bea, "read to the newest", 0, 0)
}

// A mention in a reply only its thread shows is read by the thread's
// marker: a channel read leaves it, a thread read clears it. A reply also
// sent to the channel is read by either marker, as its activity item is.
func TestAlertCountsInThreads(t *testing.T) {
	fixture := newAlertsFixture(t)
	root := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "thread starts here"})
	inThread := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " in the thread", ThreadRootId: root.Id})
	fixture.expect(fixture.bea, "mention in a thread-only reply", 1, 1)

	fixture.markChannelRead(fixture.bea, "")
	fixture.expect(fixture.bea, "after reading the channel", 1, 1)

	if _, err := fixture.svc.MarkThreadRead(fixture.bea, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id, ReplyId: inThread.Id})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "after reading the thread", 0, 0)

	// A reply to bea's own reply in the thread counts the same way.
	beas := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "noted", ThreadRootId: root.Id})
	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: "good", ThreadRootId: root.Id, ReplyToMessageId: beas.Id})
	fixture.expect(fixture.bea, "reply to her thread reply", 1, 1)
	if _, err := fixture.svc.MarkThreadRead(fixture.bea, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "thread read again", 0, 0)

	// Also sent to the channel: either marker reads it.
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " for everyone", ThreadRootId: root.Id, AlsoSendToChannel: true})
	fixture.expect(fixture.bea, "mention in a reply also sent to the channel", 1, 1)
	fixture.markChannelRead(fixture.bea, "")
	fixture.expect(fixture.bea, "channel read clears an also-sent reply", 0, 0)
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " for everyone again", ThreadRootId: root.Id, AlsoSendToChannel: true})
	fixture.expect(fixture.bea, "another also-sent mention", 1, 1)
	if _, err := fixture.svc.MarkThreadRead(fixture.bea, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "thread read clears an also-sent reply", 0, 0)
	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: "good, all", ThreadRootId: root.Id, ReplyToMessageId: beas.Id, AlsoSendToChannel: true})
	fixture.expect(fixture.bea, "also-sent reply to her thread reply", 1, 1)
	fixture.markChannelRead(fixture.bea, "")
	fixture.expect(fixture.bea, "channel read clears it", 0, 0)
}

// A deleted message stops counting, and a blocked author never counts:
// deleting a message deletes its items, and blocking deletes the ones
// the blocked person caused.
func TestAlertCountsSkipDeletedAndBlocked(t *testing.T) {
	fixture := newAlertsFixture(t)
	beas := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "a question"})
	mention := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " one"})
	reply := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "an answer", ReplyToMessageId: beas.Id})
	fixture.expect(fixture.bea, "a mention and a reply", 2, 2)

	for _, id := range []string{mention.Id, reply.Id} {
		if _, err := fixture.svc.DeleteMessage(fixture.owner, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: id})); err != nil {
			t.Fatal(err)
		}
	}
	fixture.expect(fixture.bea, "both deleted", 0, 0)

	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " from cass"})
	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: "also from cass", ReplyToMessageId: beas.Id})
	fixture.expect(fixture.bea, "before the block", 2, 2)
	if _, err := fixture.svc.BlockUser(fixture.bea, connect.NewRequest(&chatv1.BlockUserRequest{UserId: authctx.UserID(fixture.cass)})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "after blocking cass", 0, 0)
	// The other way round silences nothing: cass being blocked by someone
	// else is not bea's business.
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " from ada"})
	fixture.expect(fixture.bea, "a mention by someone unblocked", 1, 1)
}

// A channel mute, a space mute and a thread mute each zero what they
// cover and nothing else.
func TestAlertCountsHonourMutes(t *testing.T) {
	fixture := newAlertsFixture(t)
	side, err := fixture.svc.CreateChannel(fixture.owner, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: fixture.spaceID, Name: "side"}))
	if err != nil {
		t.Fatal(err)
	}
	sideID := side.Msg.Channel.Id
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " in general"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: sideID, Content: mentionOf(fixture.bea) + " on the side"})
	fixture.expect(fixture.bea, "two channels", 1, 2)

	if _, err := fixture.svc.SetChannelMuted(fixture.bea, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: sideID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "side muted", 1, 1)
	if got := fixture.channelAlerts(fixture.bea, sideID); got != 0 {
		t.Errorf("muted channel alert_count = %d, want 0", got)
	}

	if _, err := fixture.svc.SetSpaceMuted(fixture.bea, connect.NewRequest(&chatv1.SetSpaceMutedRequest{SpaceId: fixture.spaceID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "space muted", 0, 0)
	if _, err := fixture.svc.SetSpaceMuted(fixture.bea, connect.NewRequest(&chatv1.SetSpaceMutedRequest{SpaceId: fixture.spaceID, Muted: false})); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.SetChannelMuted(fixture.bea, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: sideID, Muted: false})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "unmuted again", 1, 2)

	root := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "a thread"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " in it", ThreadRootId: root.Id})
	fixture.expect(fixture.bea, "mention in a thread", 2, 3)
	if _, err := fixture.svc.SetThreadMuted(fixture.bea, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "thread muted", 1, 2)
}

// A direct message's alert_count is always 0: unread_count is the number
// that matters there.
func TestAlertCountsLeaveDirectMessagesToUnread(t *testing.T) {
	fixture := newAlertsFixture(t)
	dm, err := fixture.svc.OpenDirectMessage(fixture.owner, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{authctx.UserID(fixture.bea)}}))
	if err != nil {
		t.Fatal(err)
	}
	dmID := dm.Msg.DirectMessage.Channel.Id
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: dmID, Content: "psst"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: dmID, Content: mentionOf(fixture.bea) + " you there?"})
	list, err := fixture.svc.ListDirectMessages(fixture.bea, connect.NewRequest(&chatv1.ListDirectMessagesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(list.Msg.DirectMessages) != 1 {
		t.Fatalf("bea's conversations: %d, want 1", len(list.Msg.DirectMessages))
	}
	channel := list.Msg.DirectMessages[0].Channel
	if channel.UnreadCount != 2 || channel.AlertCount != 0 {
		t.Errorf("DM unread_count = %d, alert_count = %d; want 2 and 0", channel.UnreadCount, channel.AlertCount)
	}
	// Nor does the conversation reach any space's count.
	fixture.expect(fixture.bea, "after two DMs", 0, 0)
}

// A space's count is the sum over its channels, and a private channel
// the person is not in contributes nothing: a mention there never names
// them, since mentions resolve to the channel's readers.
func TestAlertCountsSumOverTheSpace(t *testing.T) {
	fixture := newAlertsFixture(t)
	side, err := fixture.svc.CreateChannel(fixture.owner, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: fixture.spaceID, Name: "side"}))
	if err != nil {
		t.Fatal(err)
	}
	secret, err := fixture.svc.CreateChannel(fixture.owner, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: fixture.spaceID, Name: "secret", Private: true}))
	if err != nil {
		t.Fatal(err)
	}
	sideID, secretID := side.Msg.Channel.Id, secret.Msg.Channel.Id
	if _, err := fixture.svc.AddChannelMembers(fixture.owner, connect.NewRequest(&chatv1.AddChannelMembersRequest{ChannelId: secretID, UserIds: []string{authctx.UserID(fixture.cass)}})); err != nil {
		t.Fatal(err)
	}
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.cass) + " in general"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: sideID, Content: mentionOf(fixture.cass) + " on the side, twice " + mentionOf(fixture.cass)})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: sideID, Content: "@channel on the side"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: secretID, Content: mentionOf(fixture.cass) + " " + mentionOf(fixture.bea) + " in secret"})

	if got := fixture.channelAlerts(fixture.cass, fixture.channelID); got != 1 {
		t.Errorf("cass in general = %d, want 1", got)
	}
	if got := fixture.channelAlerts(fixture.cass, sideID); got != 2 {
		t.Errorf("cass on the side = %d, want 2", got)
	}
	if got := fixture.channelAlerts(fixture.cass, secretID); got != 1 {
		t.Errorf("cass in secret = %d, want 1", got)
	}
	if got := fixture.spaceAlerts(fixture.cass); got != 4 {
		t.Errorf("cass's space = %d, want 4", got)
	}
	// Bea is not in secret: only the @channel on the side reaches her.
	if got := fixture.channelAlerts(fixture.bea, sideID); got != 1 {
		t.Errorf("bea on the side = %d, want 1", got)
	}
	if got := fixture.spaceAlerts(fixture.bea); got != 1 {
		t.Errorf("bea's space = %d, want 1", got)
	}
}

// Losing a channel takes its alerts with it: a mention written while
// bea could read a private channel stops counting for the space once she
// is removed from it, though the row is still there. (After leaving the
// space itself no list answers for it, so there is nothing to observe.)
func TestAlertCountsStopWithChannelAccess(t *testing.T) {
	fixture := newAlertsFixture(t)
	secret, err := fixture.svc.CreateChannel(fixture.owner, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: fixture.spaceID, Name: "secret", Private: true}))
	if err != nil {
		t.Fatal(err)
	}
	secretID := secret.Msg.Channel.Id
	if _, err := fixture.svc.AddChannelMembers(fixture.owner, connect.NewRequest(&chatv1.AddChannelMembersRequest{ChannelId: secretID, UserIds: []string{authctx.UserID(fixture.bea)}})); err != nil {
		t.Fatal(err)
	}
	beas := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: secretID, Content: "is this the secret one?"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: secretID, Content: mentionOf(fixture.bea) + " it is"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: secretID, Content: "yes", ReplyToMessageId: beas.Id})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " in general"})
	if got := fixture.channelAlerts(fixture.bea, secretID); got != 2 {
		t.Errorf("bea in secret = %d, want 2", got)
	}
	fixture.expect(fixture.bea, "while in secret", 1, 3)

	if _, err := fixture.svc.RemoveChannelMember(fixture.owner, connect.NewRequest(&chatv1.RemoveChannelMemberRequest{ChannelId: secretID, UserId: authctx.UserID(fixture.bea)})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "removed from secret", 1, 1)
}

// A deleted root kept as a placeholder for its living thread counts for
// unread_count but not here, and neither does a deleted reply kept the
// same way.
func TestAlertCountsSkipPlaceholders(t *testing.T) {
	fixture := newAlertsFixture(t)
	root := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " a root with a thread"})
	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: "a reply in it", ThreadRootId: root.Id})
	fixture.expect(fixture.bea, "mentioned in a root", 1, 1)
	if _, err := fixture.svc.DeleteMessage(fixture.owner, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: root.Id})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "root deleted, thread alive", 0, 0)

	beas := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "my own message"})
	reply := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "replying, and starting a thread", ReplyToMessageId: beas.Id})
	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: "in the reply's thread", ThreadRootId: reply.Id})
	fixture.expect(fixture.bea, "replied to", 1, 1)
	if _, err := fixture.svc.DeleteMessage(fixture.owner, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: reply.Id})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "reply deleted, its thread alive", 0, 0)
}

// A thread_reply item, for a reply in a thread the person is in that
// neither mentions them nor replies to them, never counts.
func TestAlertCountsSkipThreadReplies(t *testing.T) {
	fixture := newAlertsFixture(t)
	root := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "bea's thread"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "joining in", ThreadRootId: root.Id})
	var items int
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM activity_items WHERE user_id = $1 AND kind = 'thread_reply' AND read_at IS NULL`,
		authctx.UserID(fixture.bea)).Scan(&items); err != nil {
		t.Fatal(err)
	}
	if items != 1 {
		t.Fatalf("bea's unread thread_reply items = %d, want 1", items)
	}
	fixture.expect(fixture.bea, "a plain reply in her thread", 0, 0)
}

// newVoiceRoom adds a voice channel to the fixture's space.
func (f *alertsFixture) newVoiceRoom(name string) string {
	f.t.Helper()
	voice, err := f.svc.CreateChannel(f.owner, connect.NewRequest(&chatv1.CreateChannelRequest{
		SpaceId: f.spaceID, Name: name, Kind: chatv1.ChannelKind_CHANNEL_KIND_VOICE,
	}))
	if err != nil {
		f.t.Fatal(err)
	}
	return voice.Msg.Channel.Id
}

// A voice room's chat badges exactly like a text channel: a mention or
// reply there counts on its row and its space pill, and reading the chat
// clears it.
func TestAlertCountsIncludeVoiceRooms(t *testing.T) {
	fixture := newAlertsFixture(t)
	loungeID := fixture.newVoiceRoom("lounge")
	beas := fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: loungeID, Content: "anyone in?"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: loungeID, Content: mentionOf(fixture.bea) + " in the lounge"})
	reply := fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: loungeID, Content: "here", ReplyToMessageId: beas.Id})
	if got := fixture.channelAlerts(fixture.bea, loungeID); got != 2 {
		t.Errorf("voice channel alert_count = %d, want 2", got)
	}
	fixture.expect(fixture.bea, "a mention and a reply in a voice room", 0, 2)
	fixture.expect(fixture.cass, "cass, a bystander", 0, 0)

	if _, err := fixture.svc.MarkChannelRead(fixture.bea, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: loungeID, MessageId: reply.Id})); err != nil {
		t.Fatal(err)
	}
	if got := fixture.channelAlerts(fixture.bea, loungeID); got != 0 {
		t.Errorf("voice channel alert_count after reading = %d, want 0", got)
	}
	fixture.expect(fixture.bea, "the voice room's chat read", 0, 0)
}

// A muted voice room counts nothing, like a muted text channel.
func TestAlertCountsSkipMutedVoiceRooms(t *testing.T) {
	fixture := newAlertsFixture(t)
	loungeID := fixture.newVoiceRoom("lounge")
	if _, err := fixture.svc.SetChannelMuted(fixture.bea, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: loungeID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: loungeID, Content: mentionOf(fixture.bea) + " in the lounge"})
	if got := fixture.channelAlerts(fixture.bea, loungeID); got != 0 {
		t.Errorf("muted voice channel alert_count = %d, want 0", got)
	}
	fixture.expect(fixture.bea, "a mention in a muted voice room", 0, 0)
}

// A voice room hidden because the space turned voice off counts nothing:
// its row is not listed, so the space's sum, and the app icon's total,
// leave it out too. Turning voice back on brings the count back.
func TestAlertCountsSkipHiddenVoiceRooms(t *testing.T) {
	fixture := newAlertsFixture(t)
	loungeID := fixture.newVoiceRoom("lounge")
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: loungeID, Content: mentionOf(fixture.bea) + " in the lounge"})
	fixture.expect(fixture.bea, "a mention in a shown voice room", 0, 1)

	setVoice := func(on bool) {
		t.Helper()
		if _, err := fixture.svc.UpdateSpace(fixture.owner, connect.NewRequest(&chatv1.UpdateSpaceRequest{SpaceId: fixture.spaceID, VoiceEnabled: &on})); err != nil {
			t.Fatal(err)
		}
	}
	setVoice(false)
	fixture.expect(fixture.bea, "voice turned off for the space", 0, 0)
	waiting, err := fixture.svc.WaitingTotal(context.Background(), authctx.UserID(fixture.bea))
	if err != nil {
		t.Fatal(err)
	}
	if waiting != 0 {
		t.Errorf("waiting total with the voice room hidden = %d, want 0", waiting)
	}

	setVoice(true)
	fixture.expect(fixture.bea, "voice on again", 0, 1)
}

// A voice room hidden because the instance has no voice counts nothing
// either, on the space or in the app icon's total, and counts again when
// voice is back.
func TestAlertCountsSkipVoiceRoomsWithVoiceOffForTheInstance(t *testing.T) {
	fixture := newAlertsFixture(t)
	policy := &voicePolicy{on: true}
	fixture.svc.UseInstancePolicy(policy)
	loungeID := fixture.newVoiceRoom("lounge")
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{ChannelId: loungeID, Content: mentionOf(fixture.bea) + " in the lounge"})
	fixture.expect(fixture.bea, "a mention in a shown voice room", 0, 1)

	policy.on = false
	fixture.expect(fixture.bea, "voice off for the instance", 0, 0)
	waiting, err := fixture.svc.WaitingTotal(context.Background(), authctx.UserID(fixture.bea))
	if err != nil {
		t.Fatal(err)
	}
	if waiting != 0 {
		t.Errorf("waiting total with voice off for the instance = %d, want 0", waiting)
	}

	policy.on = true
	fixture.expect(fixture.bea, "voice on again", 0, 1)
}

// The counts are of unread activity items, so reading them in Activity
// clears them as opening the place would: by tab, by section, by card,
// by id, or everything. A section or tab reads only its own: the Direct
// messages section and the Threads tab leave a channel's mention.
func TestAlertCountsClearWithActivity(t *testing.T) {
	fixture := newAlertsFixture(t)
	beaID := authctx.UserID(fixture.bea)
	markRead := func(req *chatv1.MarkActivityReadRequest) {
		t.Helper()
		if _, err := fixture.svc.MarkActivityRead(fixture.bea, connect.NewRequest(req)); err != nil {
			t.Fatal(err)
		}
	}
	forYou, threads := chatv1.ActivityTab_ACTIVITY_TAB_FOR_YOU, chatv1.ActivityTab_ACTIVITY_TAB_THREADS
	beas := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "a question"})
	root := fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: "a thread"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " one"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "an answer", ReplyToMessageId: beas.Id})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " in the thread", ThreadRootId: root.Id})
	fixture.expect(fixture.bea, "a mention, a reply and a mention in a thread", 3, 3)

	markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou, Section: chatv1.ActivitySection_ACTIVITY_SECTION_DIRECT_MESSAGES})
	fixture.expect(fixture.bea, "the Direct messages section read", 3, 3)
	markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: threads})
	fixture.expect(fixture.bea, "the Threads tab read", 2, 2)
	markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou, Section: chatv1.ActivitySection_ACTIVITY_SECTION_MENTIONS})
	fixture.expect(fixture.bea, "the Mentions and replies section read", 0, 0)

	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " two"})
	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " from cass"})
	fixture.expect(fixture.bea, "two more", 2, 2)
	markRead(&chatv1.MarkActivityReadRequest{All: true, Tab: forYou})
	fixture.expect(fixture.bea, "For you read", 0, 0)

	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " three"})
	fixture.send(fixture.cass, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " from cass again"})
	markRead(&chatv1.MarkActivityReadRequest{CardKeys: []string{"mentions:" + fixture.channelID + ":" + authctx.UserID(fixture.owner) + ":unread"}})
	fixture.expect(fixture.bea, "ada's card read", 1, 1)
	var itemID string
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT id::text FROM activity_items WHERE user_id = $1 AND read_at IS NULL`, beaID).Scan(&itemID); err != nil {
		t.Fatal(err)
	}
	markRead(&chatv1.MarkActivityReadRequest{Ids: []string{itemID}})
	fixture.expect(fixture.bea, "cass's item read", 0, 0)

	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " four"})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " in the thread again", ThreadRootId: root.Id})
	fixture.expect(fixture.bea, "two more again", 2, 2)
	markRead(&chatv1.MarkActivityReadRequest{All: true})
	fixture.expect(fixture.bea, "everything read", 0, 0)
}

// A space the person has left answers no list, but the icon's total
// counts every space: a mention left unread in a public channel there
// stops counting with the channel no longer theirs to read.
func TestAlertCountsStopWhenLeavingTheSpace(t *testing.T) {
	fixture := newAlertsFixture(t)
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " before you go"})
	total := func() int {
		t.Helper()
		got, err := fixture.svc.WaitingTotal(context.Background(), authctx.UserID(fixture.bea))
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	if got := total(); got != 1 {
		t.Fatalf("bea's total while in the space = %d, want 1", got)
	}
	if _, err := fixture.svc.LeaveSpace(fixture.bea, connect.NewRequest(&chatv1.LeaveSpaceRequest{SpaceId: fixture.spaceID})); err != nil {
		t.Fatal(err)
	}
	if got := total(); got != 0 {
		t.Errorf("bea's total after leaving = %d, want 0", got)
	}
}

// A post through the person's own token reads nothing: a mention waiting
// for them stays unread and red, the post leaves the channel unread, and
// opening the channel clears both. A reply in a thread the same, by the
// thread's marker.
func TestAlertCountsStayAfterATokensPost(t *testing.T) {
	fixture := newAlertsFixture(t)
	beaID := authctx.UserID(fixture.bea)
	token := authctx.WithIdentity(context.Background(), authctx.Identity{UserID: beaID, Role: authctx.RoleMember, Kind: authctx.KindPerson,
		Credential: authctx.Credential{ID: uuid.NewString(), Kind: authctx.CredentialPersonalToken,
			Grants: []authctx.Action{authctx.MessagesRead, authctx.MessagesPost, authctx.PreferencesManage, authctx.ActivityRead}}})
	unreadItems := func() int {
		t.Helper()
		var count int
		if err := fixture.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM activity_items WHERE user_id = $1 AND read_at IS NULL`, beaID).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}
	unread := func() int32 {
		t.Helper()
		res, err := fixture.svc.ListChannels(fixture.bea, connect.NewRequest(&chatv1.ListChannelsRequest{SpaceId: fixture.spaceID}))
		if err != nil {
			t.Fatal(err)
		}
		for _, channel := range res.Msg.Channels {
			if channel.Id == fixture.channelID {
				return channel.UnreadCount
			}
		}
		t.Fatal("general not listed")
		return 0
	}
	fixture.markChannelRead(fixture.bea, "")
	fixture.send(token, &chatv1.SendMessageRequest{Content: "posted by a script"})
	if got := unread(); got != 1 {
		t.Errorf("unread after the token's post alone = %d, want 1", got)
	}
	fixture.markChannelRead(fixture.bea, "")
	if got := unread(); got != 0 {
		t.Errorf("unread after opening = %d, want 0", got)
	}

	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " the gate"})
	fixture.send(token, &chatv1.SendMessageRequest{Content: "posted by a script again"})
	if got := unreadItems(); got != 1 {
		t.Fatalf("bea's unread items after the token's post = %d, want 1", got)
	}
	fixture.expect(fixture.bea, "a mention, then the token's post", 1, 1)
	if got := unread(); got != 2 {
		t.Errorf("unread = %d, want the mention and the post", got)
	}
	fixture.markChannelRead(fixture.bea, "")
	fixture.expect(fixture.bea, "opened", 0, 0)
	if got := unreadItems(); got != 0 {
		t.Errorf("unread items after opening = %d, want 0", got)
	}

	root := fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: "a thread"})
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "in it", ThreadRootId: root.Id})
	fixture.send(fixture.owner, &chatv1.SendMessageRequest{Content: mentionOf(fixture.bea) + " in it", ThreadRootId: root.Id})
	fixture.send(token, &chatv1.SendMessageRequest{Content: "a script's reply", ThreadRootId: root.Id})
	fixture.expect(fixture.bea, "a mention in a thread, then the token's reply", 1, 1)
	if _, err := fixture.svc.MarkThreadRead(fixture.bea, connect.NewRequest(&chatv1.MarkThreadReadRequest{MessageId: root.Id})); err != nil {
		t.Fatal(err)
	}
	fixture.expect(fixture.bea, "the thread opened", 0, 0)
}
