package chat_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/events"
)

// nextEvent waits briefly for one event on a subscription.
func nextEvent(t *testing.T, sub *events.Subscription) *realtimev1.ServerEvent {
	t.Helper()
	select {
	case ev := <-sub.Events():
		return ev
	case <-time.After(2 * time.Second):
		t.Fatal("no event within 2s")
		return nil
	}
}

func noEvent(t *testing.T, sub *events.Subscription) {
	t.Helper()
	select {
	case ev := <-sub.Events():
		t.Fatalf("unexpected event: %v", ev.Payload)
	case <-time.After(150 * time.Millisecond):
	}
}

func TestDirectMessages(t *testing.T) {
	pool, bus, svc := newTestService(t)

	alice := newUser(t, pool, "alice", authctx.RoleMember)
	bob := newUser(t, pool, "bob", authctx.RoleMember)
	stranger := newUser(t, pool, "stranger", authctx.RoleMember)
	operator := newUser(t, pool, "operator", authctx.RoleAdmin)
	aliceID, bobID := authctx.UserID(alice), authctx.UserID(bob)

	sp, err := svc.CreateSpace(alice, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID := sp.Msg.Space.Id
	inv, err := svc.CreateInvite(alice, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: spaceID}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.JoinSpace(bob, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
		t.Fatal(err)
	}

	// ---- opening ----
	_, err = svc.OpenDirectMessage(stranger, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{aliceID}}))
	if code(err) != connect.CodePermissionDenied {
		t.Errorf("DM without a shared space: want permission_denied, got %v", err)
	}
	_, err = svc.OpenDirectMessage(operator, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{uuid.NewString()}}))
	if code(err) != connect.CodeNotFound {
		t.Errorf("DM with unknown user: want not_found, got %v", err)
	}

	aliceSub := bus.Subscribe("user:" + aliceID)
	defer aliceSub.Close()
	bobSub := bus.Subscribe("user:" + bobID)
	defer bobSub.Close()

	opened, err := svc.OpenDirectMessage(alice, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{bobID}}))
	if err != nil {
		t.Fatalf("alice opens DM with bob: %v", err)
	}
	dm := opened.Msg.DirectMessage
	if dm.Channel.Kind != chatv1.ChannelKind_CHANNEL_KIND_DM || dm.Channel.SpaceId != "" {
		t.Errorf("DM channel: got kind %v space %q", dm.Channel.Kind, dm.Channel.SpaceId)
	}
	if len(dm.Participants) != 2 {
		t.Errorf("participants: got %d, want 2", len(dm.Participants))
	}
	for _, sub := range []*events.Subscription{aliceSub, bobSub} {
		ev := nextEvent(t, sub)
		if created := ev.GetChannelCreated(); created == nil || created.Id != dm.Channel.Id {
			t.Errorf("want ChannelCreated for the DM on both personal topics, got %v", ev.Payload)
		}
	}
	// Idempotent from either side.
	again, err := svc.OpenDirectMessage(bob, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{aliceID}}))
	if err != nil {
		t.Fatal(err)
	}
	if again.Msg.DirectMessage.Channel.Id != dm.Channel.Id {
		t.Errorf("reopening from the other side made a new channel")
	}
	noEvent(t, aliceSub)
	// The caller is in it already, so naming them adds nobody, and an id
	// in capitals is the same person.
	for _, ids := range [][]string{{bobID, aliceID}, {strings.ToUpper(bobID)}} {
		same, err := svc.OpenDirectMessage(alice, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: ids}))
		if err != nil {
			t.Fatal(err)
		}
		if same.Msg.DirectMessage.Channel.Id != dm.Channel.Id || len(same.Msg.DirectMessage.Participants) != 2 {
			t.Errorf("opening with %v made another conversation", ids)
		}
	}
	noEvent(t, aliceSub)
	// An instance admin may open one without a shared space.
	if _, err := svc.OpenDirectMessage(operator, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{bobID}})); err != nil {
		t.Errorf("admin opens DM: %v", err)
	}
	nextEvent(t, bobSub) // its ChannelCreated

	// ---- not a space channel ----
	if _, err := svc.CreateChannel(alice, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: spaceID, Name: "x", Kind: chatv1.ChannelKind_CHANNEL_KIND_DM})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("CreateChannel kind DM: want invalid_argument, got %v", err)
	}
	name := "renamed"
	if _, err := svc.UpdateChannel(alice, connect.NewRequest(&chatv1.UpdateChannelRequest{ChannelId: dm.Channel.Id, Name: &name})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("rename DM: want invalid_argument, got %v", err)
	}
	if _, err := svc.DeleteChannel(alice, connect.NewRequest(&chatv1.DeleteChannelRequest{ChannelId: dm.Channel.Id})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("delete DM: want invalid_argument, got %v", err)
	}
	chans, err := svc.ListChannels(alice, connect.NewRequest(&chatv1.ListChannelsRequest{SpaceId: spaceID}))
	if err != nil {
		t.Fatal(err)
	}
	for _, channel := range chans.Msg.Channels {
		if channel.Id == dm.Channel.Id {
			t.Errorf("the DM shows up in the space's channel list")
		}
	}

	// ---- messaging ----
	sent, err := svc.SendMessage(alice, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: dm.Channel.Id, Content: "hi bob"}))
	if err != nil {
		t.Fatalf("alice sends: %v", err)
	}
	if sent.Msg.Message.SpaceId != "" {
		t.Errorf("DM message carries space %q", sent.Msg.Message.SpaceId)
	}
	// Bob: the message on his topic, and a dm activity item.
	var gotMessage, gotActivity bool
	for index := 0; index < 2; index++ {
		ev := nextEvent(t, bobSub)
		if message := ev.GetMessageCreated(); message != nil && message.Id == sent.Msg.Message.Id {
			gotMessage = true
		}
		if item := ev.GetActivityItemCreated(); item != nil && item.Item.Kind == chatv1.ActivityKind_ACTIVITY_KIND_DM &&
			item.Item.ChannelId == dm.Channel.Id && item.Item.SpaceId == "" {
			gotActivity = true
		}
	}
	if !gotMessage || !gotActivity {
		t.Errorf("bob: message %v, dm activity %v", gotMessage, gotActivity)
	}
	// Alice: her marker at her own message, then the message, and no
	// activity item.
	if read := nextEvent(t, aliceSub).GetChannelRead(); read == nil || read.LastReadMessageId != sent.Msg.Message.Id {
		t.Errorf("alice: want her ChannelRead first, got %v", read)
	}
	if ev := nextEvent(t, aliceSub); ev.GetMessageCreated() == nil {
		t.Errorf("alice: want her own MessageCreated, got %v", ev.Payload)
	}
	noEvent(t, aliceSub)

	// A second message before bob reads: an item of its own, beside
	// the first, with its own event.
	second, err := svc.SendMessage(alice, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: dm.Channel.Id, Content: "you there?"}))
	if err != nil {
		t.Fatal(err)
	}
	var heard *chatv1.ActivityItem
	for index := 0; index < 2; index++ {
		if item := nextEvent(t, bobSub).GetActivityItemCreated(); item != nil {
			heard = item.Item
		}
	}
	if heard == nil || heard.MessageId != second.Msg.Message.Id || heard.Preview != "you there?" {
		t.Errorf("second DM: want its activity event, got %v", heard)
	}
	drainEvents(aliceSub)
	bobNotes, err := svc.HeldActivity(bob)
	if err != nil {
		t.Fatal(err)
	}
	if items := bobNotes; len(items) != 2 || items[0].MessageId != second.Msg.Message.Id ||
		items[1].MessageId != sent.Msg.Message.Id || chat.UnreadActivity(bobNotes) != 2 {
		t.Errorf("bob's feed after two DMs: want an item for each, newest first, got %d (unread %d)", len(items), chat.UnreadActivity(bobNotes))
	}

	if _, err := svc.ListMessages(stranger, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: dm.Channel.Id})); code(err) != connect.CodePermissionDenied {
		t.Errorf("stranger reads DM: want permission_denied, got %v", err)
	}
	if _, err := svc.SendMessage(stranger, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: dm.Channel.Id, Content: "hey"})); code(err) != connect.CodePermissionDenied {
		t.Errorf("stranger writes DM: want permission_denied, got %v", err)
	}
	// The operator is not a participant either; an admin has no way in.
	if _, err := svc.ListMessages(operator, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: dm.Channel.Id})); code(err) != connect.CodePermissionDenied {
		t.Errorf("admin reads a DM they're not in: want permission_denied, got %v", err)
	}

	list, err := svc.ListMessages(bob, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: dm.Channel.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if len(list.Msg.Messages) != 2 || list.Msg.Messages[0].Content != "hi bob" {
		t.Errorf("bob's view: %v", list.Msg.Messages)
	}

	// ---- list, unread, read marker ----
	bobs, err := svc.ListDirectMessages(bob, connect.NewRequest(&chatv1.ListDirectMessagesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(bobs.Msg.DirectMessages) != 2 { // alice, operator
		t.Fatalf("bob's DM list: got %d, want 2", len(bobs.Msg.DirectMessages))
	}
	first := bobs.Msg.DirectMessages[0]
	if first.Channel.Id != dm.Channel.Id {
		t.Errorf("the DM with activity should list first")
	}
	if first.Channel.UnreadCount != 2 || first.Channel.LastMessageId != second.Msg.Message.Id {
		t.Errorf("bob's unread: count %d last %q", first.Channel.UnreadCount, first.Channel.LastMessageId)
	}
	if _, err := svc.MarkChannelRead(bob, connect.NewRequest(&chatv1.MarkChannelReadRequest{ChannelId: dm.Channel.Id})); err != nil {
		t.Fatal(err)
	}
	if ev := nextEvent(t, bobSub); ev.GetChannelRead() == nil || ev.GetChannelRead().SpaceId != "" {
		t.Errorf("want ChannelRead with empty space, got %v", ev.Payload)
	}
	bobs, _ = svc.ListDirectMessages(bob, connect.NewRequest(&chatv1.ListDirectMessagesRequest{}))
	if bobs.Msg.DirectMessages[0].Channel.UnreadCount != 0 {
		t.Errorf("after MarkChannelRead: unread %d", bobs.Msg.DirectMessages[0].Channel.UnreadCount)
	}

	// ---- mentions and replies in a DM: one alert, not two ----
	reply, err := svc.SendMessage(bob, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: dm.Channel.Id, Content: mentionOf(alice) + " hi back @channel", ReplyToMessageId: sent.Msg.Message.Id,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if reply.Msg.Message.MentionsEntireChannel || len(reply.Msg.Message.MentionUserIds) != 1 {
		t.Errorf("DM mentions: entire channel=%v ids=%v", reply.Msg.Message.MentionsEntireChannel, reply.Msg.Message.MentionUserIds)
	}
	notes, err := svc.HeldActivity(alice)
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) != 1 || notes[0].Kind != chatv1.ActivityKind_ACTIVITY_KIND_MENTION {
		t.Errorf("alice's activity: want one mention, got %v", notes)
	}

	// ---- deleting: own only ----
	if _, err := svc.DeleteMessage(alice, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: reply.Msg.Message.Id})); code(err) != connect.CodePermissionDenied {
		t.Errorf("delete the other's DM message: want permission_denied, got %v", err)
	}
	if _, err := svc.DeleteMessage(bob, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: reply.Msg.Message.Id})); err != nil {
		t.Errorf("delete own DM message: %v", err)
	}

	// ---- reactions fan out on personal topics ----
	drainEvents(aliceSub)
	if _, err := svc.ToggleReaction(bob, connect.NewRequest(&chatv1.ToggleReactionRequest{MessageId: sent.Msg.Message.Id, Emoji: "👍"})); err != nil {
		t.Fatal(err)
	}
	if ev := nextEvent(t, aliceSub); ev.GetReactionsChanged() == nil {
		t.Errorf("alice: want ReactionsChanged, got %v", ev.Payload)
	}

	// The port the files module and gateway use.
	ids, _, err := svc.ChannelPeople(context.Background(), dm.Channel.Id)
	if err != nil || len(ids) != 2 {
		t.Errorf("ChannelPeople: %v %v", ids, err)
	}
	if ok, _ := svc.IsChannelMember(context.Background(), aliceID, dm.Channel.Id); !ok {
		t.Errorf("IsChannelMember(alice, dm) = false")
	}
	if sp, _, err := svc.ChannelSpaceToPostIn(context.Background(), bobID, dm.Channel.Id); err != nil || sp != "" {
		t.Errorf("ChannelSpaceToPostIn(dm) = %q, %v", sp, err)
	}
}

// An active instance admin is reachable by anyone on the server; every
// other rule of a conversation still holds.
func TestDirectMessageReachesAdmins(t *testing.T) {
	pool, _, svc := newTestService(t)

	alice := newUser(t, pool, "alice", authctx.RoleMember)
	friend := newUser(t, pool, "friend", authctx.RoleMember)
	stranger := newUser(t, pool, "stranger", authctx.RoleMember)
	operator := newUser(t, pool, "operator", authctx.RoleAdmin)
	second := newUser(t, pool, "second", authctx.RoleAdmin)
	former := newUser(t, pool, "former", authctx.RoleAdmin)
	operatorID, secondID := authctx.UserID(operator), authctx.UserID(second)
	if _, err := pool.Exec(context.Background(),
		`UPDATE users SET deactivated_at = now() WHERE id = $1`, authctx.UserID(former)); err != nil {
		t.Fatal(err)
	}
	sp, err := svc.CreateSpace(alice, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	joinSpace(t, svc, alice, sp.Msg.Space.Id, friend)

	open := func(who context.Context, ids ...string) error {
		_, err := svc.OpenDirectMessage(who, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: ids}))
		return err
	}
	for _, tc := range []struct {
		name string
		ids  []string
		want connect.Code
	}{
		{"an admin with no shared space", []string{operatorID}, 0},
		{"two admins", []string{operatorID, secondID}, 0},
		{"an admin and someone in a shared space", []string{operatorID, authctx.UserID(friend)}, 0},
		{"a stranger who is no admin", []string{authctx.UserID(stranger)}, connect.CodePermissionDenied},
		{"an admin and a stranger", []string{operatorID, authctx.UserID(stranger)}, connect.CodePermissionDenied},
		{"a deactivated admin", []string{authctx.UserID(former)}, connect.CodePermissionDenied},
	} {
		err := open(alice, tc.ids...)
		if tc.want == 0 && err != nil {
			t.Errorf("%s: %v", tc.name, err)
		}
		if tc.want != 0 && code(err) != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, err, tc.want)
		}
	}

	// A block still refuses, whichever of the two made it.
	if _, err := svc.BlockUser(second, connect.NewRequest(&chatv1.BlockUserRequest{UserId: authctx.UserID(stranger)})); err != nil {
		t.Fatal(err)
	}
	if err := open(stranger, secondID); code(err) != connect.CodePermissionDenied {
		t.Errorf("a member the admin blocked: want permission_denied, got %v", err)
	}
	if _, err := svc.BlockUser(stranger, connect.NewRequest(&chatv1.BlockUserRequest{UserId: operatorID})); err != nil {
		t.Fatal(err)
	}
	if err := open(stranger, operatorID); code(err) != connect.CodePermissionDenied {
		t.Errorf("a member who blocked the admin: want permission_denied, got %v", err)
	}
}

func drainEvents(sub *events.Subscription) {
	for {
		select {
		case <-sub.Events():
		default:
			return
		}
	}
}

func TestCloseSpaceChannelIsNotFound(t *testing.T) {
	pool := dbtest.New(t)
	svc := chat.New(pool, events.NewInProcBus(), noDirectory{})
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	sp, err := svc.CreateSpace(ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	channels, err := svc.ListChannels(ada, connect.NewRequest(&chatv1.ListChannelsRequest{SpaceId: sp.Msg.Space.Id}))
	if err != nil || len(channels.Msg.Channels) == 0 {
		t.Fatalf("list channels: %v", err)
	}
	res, err := svc.SetDirectMessageClosed(ada, connect.NewRequest(&chatv1.SetDirectMessageClosedRequest{
		ChannelId: channels.Msg.Channels[0].Id, Closed: true,
	}))
	if res != nil || code(err) != connect.CodeNotFound {
		t.Errorf("closing a space channel: want not_found, got %v, %v", res, err)
	}
}

// The list's preview line: the newest message as one line, its author and
// time, with mentions as names, and nothing to quote once it is deleted.
func TestDirectMessageLastMessage(t *testing.T) {
	pool, _, svc := newTestService(t)
	alice := newUser(t, pool, "alice", authctx.RoleMember)
	bob := newUser(t, pool, "bob", authctx.RoleMember)

	sp, err := svc.CreateSpace(alice, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	inv, err := svc.CreateInvite(alice, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: sp.Msg.Space.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.JoinSpace(bob, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
		t.Fatal(err)
	}
	opened, err := svc.OpenDirectMessage(alice, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{authctx.UserID(bob)}}))
	if err != nil {
		t.Fatal(err)
	}
	channelID := opened.Msg.DirectMessage.Channel.Id
	if last := opened.Msg.DirectMessage.LastMessage; last != nil {
		t.Errorf("a new conversation has no last message, got %v", last)
	}
	bobsLast := func() *chatv1.DirectMessageLast {
		t.Helper()
		res, err := svc.ListDirectMessages(bob, connect.NewRequest(&chatv1.ListDirectMessagesRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		if len(res.Msg.DirectMessages) != 1 {
			t.Fatalf("bob's list: want one conversation, got %d", len(res.Msg.DirectMessages))
		}
		return res.Msg.DirectMessages[0].LastMessage
	}

	sent, err := svc.SendMessage(alice, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: channelID, Content: "**Saturday?** " + mentionOf(bob),
	}))
	if err != nil {
		t.Fatal(err)
	}
	// The token stored "someone"; the line reads bob's name as it is now.
	if _, err := pool.Exec(context.Background(), `UPDATE users SET username = 'robert' WHERE id = $1`, authctx.UserID(bob)); err != nil {
		t.Fatal(err)
	}
	last := bobsLast()
	if last == nil || last.MessageId != sent.Msg.Message.Id || last.Author.GetUsername() != "alice" ||
		last.Preview != "Saturday? @robert" || last.Deleted || !last.CreatedAt.AsTime().Equal(sent.Msg.Message.CreatedAt.AsTime()) {
		t.Errorf("last message: got %v", last)
	}

	// Reopening an existing conversation answers with the same line.
	again, err := svc.OpenDirectMessage(bob, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{authctx.UserID(alice)}}))
	if err != nil {
		t.Fatal(err)
	}
	if got := again.Msg.DirectMessage.LastMessage.GetMessageId(); got != sent.Msg.Message.Id {
		t.Errorf("OpenDirectMessage's last message: got %q", got)
	}

	// A deleted message hands the line back to the one before it.
	newer, err := svc.SendMessage(bob, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "sure"}))
	if err != nil {
		t.Fatal(err)
	}
	if got := bobsLast().GetPreview(); got != "sure" {
		t.Errorf("after bob's reply: preview %q", got)
	}
	if _, err := svc.DeleteMessage(bob, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: newer.Msg.Message.Id})); err != nil {
		t.Fatal(err)
	}
	if got := bobsLast().GetMessageId(); got != sent.Msg.Message.Id {
		t.Errorf("after the delete: last message %q, want alice's", got)
	}

	// A deleted message that still holds a thread stays newest, with
	// nothing to quote.
	if _, err := svc.SendMessage(bob, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: channelID, Content: "in a thread", ThreadRootId: sent.Msg.Message.Id,
	})); err != nil {
		t.Fatal(err)
	}
	// A reply that stays in its thread is not the conversation's newest.
	if got := bobsLast().GetMessageId(); got != sent.Msg.Message.Id {
		t.Errorf("after a thread reply: last message %q, want alice's", got)
	}
	if _, err := svc.DeleteMessage(alice, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: sent.Msg.Message.Id})); err != nil {
		t.Fatal(err)
	}
	if last := bobsLast(); last.GetMessageId() != sent.Msg.Message.Id || !last.Deleted || last.Preview != "" {
		t.Errorf("deleted thread starter: got %v", last)
	}

	// The line quotes a message, so a token without dms.read gets none,
	// from the RPCs that don't ask for it themselves.
	asToken := func(grants ...authctx.Action) context.Context {
		return authctx.WithIdentity(context.Background(), authctx.Identity{UserID: authctx.UserID(bob), Role: authctx.RoleMember, Kind: authctx.KindPerson,
			Credential: authctx.Credential{ID: uuid.NewString(), Kind: authctx.CredentialPersonalToken, Grants: grants}})
	}
	posted, err := svc.OpenDirectMessage(asToken(authctx.DMsPost), connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{authctx.UserID(alice)}}))
	if err != nil {
		t.Fatal(err)
	}
	if last := posted.Msg.DirectMessage.LastMessage; last != nil {
		t.Errorf("OpenDirectMessage with dms.post only: got %v", last)
	}
	closed, err := svc.SetDirectMessageClosed(asToken(authctx.PreferencesManage), connect.NewRequest(&chatv1.SetDirectMessageClosedRequest{ChannelId: channelID, Closed: true}))
	if err != nil {
		t.Fatal(err)
	}
	if last := closed.Msg.DirectMessage.LastMessage; last != nil {
		t.Errorf("SetDirectMessageClosed with preferences.manage only: got %v", last)
	}
	reopened, err := svc.SetDirectMessageClosed(asToken(authctx.PreferencesManage, authctx.DMsRead), connect.NewRequest(&chatv1.SetDirectMessageClosedRequest{ChannelId: channelID}))
	if err != nil {
		t.Fatal(err)
	}
	if got := reopened.Msg.DirectMessage.LastMessage.GetMessageId(); got != sent.Msg.Message.Id {
		t.Errorf("SetDirectMessageClosed with dms.read: last message %q", got)
	}
}

// A conversation with nobody else in it is the caller's own notes: one
// per person, however it is asked for, told to nobody else, and it
// alerts nobody, its owner included.
func TestNotesToSelf(t *testing.T) {
	pool, bus, svc := newTestService(t)
	alice := newUser(t, pool, "alice", authctx.RoleMember)
	bob := newUser(t, pool, "bob", authctx.RoleMember)
	aliceID, bobID := authctx.UserID(alice), authctx.UserID(bob)
	aliceSub := bus.Subscribe("user:" + aliceID)
	defer aliceSub.Close()
	bobSub := bus.Subscribe("user:" + bobID)
	defer bobSub.Close()

	// No space is needed: there is nobody to reach.
	opened, err := svc.OpenDirectMessage(alice, connect.NewRequest(&chatv1.OpenDirectMessageRequest{}))
	if err != nil {
		t.Fatalf("alice opens her notes: %v", err)
	}
	notes := opened.Msg.DirectMessage
	if notes.Channel.Kind != chatv1.ChannelKind_CHANNEL_KIND_DM || notes.Channel.SpaceId != "" {
		t.Errorf("notes channel: got kind %v space %q", notes.Channel.Kind, notes.Channel.SpaceId)
	}
	if len(notes.Participants) != 1 || notes.Participants[0].Id != aliceID {
		t.Errorf("participants: want only alice, got %v", notes.Participants)
	}
	if created := nextEvent(t, aliceSub).GetChannelCreated(); created == nil || created.Id != notes.Channel.Id {
		t.Errorf("want ChannelCreated for the notes on alice's topic")
	}

	// Her own id names the same conversation, once, twice or spelled in
	// capitals.
	for _, ids := range [][]string{{aliceID}, {aliceID, aliceID}, {strings.ToUpper(aliceID)}} {
		again, err := svc.OpenDirectMessage(alice, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: ids}))
		if err != nil {
			t.Fatal(err)
		}
		if again.Msg.DirectMessage.Channel.Id != notes.Channel.Id {
			t.Errorf("opening with %d own ids made a second notes conversation", len(ids))
		}
	}
	noEvent(t, aliceSub)

	// Something that is no id is nobody.
	if _, err := svc.OpenDirectMessage(alice, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{"alice"}})); code(err) != connect.CodeNotFound {
		t.Errorf("a name for an id: want not_found, got %v", err)
	}

	// Bob's notes are his own.
	bobs, err := svc.OpenDirectMessage(bob, connect.NewRequest(&chatv1.OpenDirectMessageRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if bobs.Msg.DirectMessage.Channel.Id == notes.Channel.Id {
		t.Fatal("bob was handed alice's notes")
	}
	nextEvent(t, bobSub) // his ChannelCreated

	sent, err := svc.SendMessage(alice, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: notes.Channel.Id, Content: "buy milk"}))
	if err != nil {
		t.Fatalf("alice writes a note: %v", err)
	}
	if read := nextEvent(t, aliceSub).GetChannelRead(); read == nil || read.LastReadMessageId != sent.Msg.Message.Id {
		t.Errorf("alice: want her ChannelRead first, got %v", read)
	}
	if message := nextEvent(t, aliceSub).GetMessageCreated(); message == nil || message.Id != sent.Msg.Message.Id {
		t.Errorf("alice: want her own MessageCreated")
	}
	// No activity item for her, and nothing at all for bob.
	noEvent(t, aliceSub)
	noEvent(t, bobSub)
	feed, err := svc.HeldActivity(alice)
	if err != nil {
		t.Fatal(err)
	}
	if len(feed) != 0 {
		t.Errorf("a note raised %d activity items", len(feed))
	}

	if _, err := svc.ListMessages(bob, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: notes.Channel.Id})); code(err) != connect.CodePermissionDenied {
		t.Errorf("bob reads alice's notes: want permission_denied, got %v", err)
	}
	if _, err := svc.SendMessage(bob, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: notes.Channel.Id, Content: "hi"})); code(err) != connect.CodePermissionDenied {
		t.Errorf("bob writes in alice's notes: want permission_denied, got %v", err)
	}

	list, err := svc.ListDirectMessages(alice, connect.NewRequest(&chatv1.ListDirectMessagesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if rows := list.Msg.DirectMessages; len(rows) != 1 || rows[0].Channel.Id != notes.Channel.Id ||
		rows[0].LastMessage.GetPreview() != "buy milk" {
		t.Errorf("alice's list: want her notes with the note as its last message, got %v", rows)
	}

	// Closed, and back by asking for it again.
	if _, err := svc.SetDirectMessageClosed(alice, connect.NewRequest(&chatv1.SetDirectMessageClosedRequest{ChannelId: notes.Channel.Id, Closed: true})); err != nil {
		t.Fatal(err)
	}
	back, err := svc.OpenDirectMessage(alice, connect.NewRequest(&chatv1.OpenDirectMessageRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if back.Msg.DirectMessage.Closed || back.Msg.DirectMessage.Channel.Id != notes.Channel.Id {
		t.Errorf("reopening the notes: closed %v", back.Msg.DirectMessage.Closed)
	}
}
