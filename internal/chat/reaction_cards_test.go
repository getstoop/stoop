package chat_test

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

func (fixture *cardsFixture) react(who context.Context, message *chatv1.Message, emoji string) {
	fixture.t.Helper()
	if _, err := fixture.svc.ToggleReaction(who, connect.NewRequest(&chatv1.ToggleReactionRequest{MessageId: message.Id, Emoji: emoji})); err != nil {
		fixture.t.Fatal(err)
	}
}

// reactedAt moves every reaction on a message by a person to a time.
func (fixture *cardsFixture) reactedAt(message *chatv1.Message, userID string, at time.Time) {
	fixture.t.Helper()
	if _, err := fixture.pool.Exec(context.Background(),
		`UPDATE message_reactions SET created_at = $3 WHERE message_id = $1 AND user_id = $2`, message.Id, userID, at); err != nil {
		fixture.t.Fatal(err)
	}
}

// reactionCards is ada's Reactions tab.
func (fixture *cardsFixture) reactionCards() []*chatv1.ReactionCard {
	fixture.t.Helper()
	res, err := fixture.svc.ListReactionCards(fixture.ada, connect.NewRequest(&chatv1.ListReactionCardsRequest{}))
	if err != nil {
		fixture.t.Fatal(err)
	}
	return res.Msg.Cards
}

// expectReactionCards checks ada's Reactions tab by message, in order.
func (fixture *cardsFixture) expectReactionCards(messages ...*chatv1.Message) []*chatv1.ReactionCard {
	fixture.t.Helper()
	cards := fixture.reactionCards()
	var got, want []string
	for _, card := range cards {
		got = append(got, card.MessageId)
	}
	for _, message := range messages {
		want = append(want, message.Id)
	}
	if strings.Join(got, " ") != strings.Join(want, " ") {
		fixture.t.Fatalf("reaction cards = %v, want %v", got, want)
	}
	return cards
}

// groupsOf is a card's reactions as "emoji:count" in order.
func groupsOf(card *chatv1.ReactionCard) string {
	var groups []string
	for _, reaction := range card.Reactions {
		groups = append(groups, fmt.Sprintf("%s:%d", reaction.Emoji, len(reaction.UserIds)))
	}
	return strings.Join(groups, " ")
}

// A card is one of ada's messages others reacted to: their reactions
// grouped, the most-used emoji first, the newest reactors first, her
// own reactions and others' messages left out.
func TestReactionCardsGroupAndOrder(t *testing.T) {
	fixture := newCardsFixture(t)
	dana := newUser(t, fixture.pool, "dana", authctx.RoleMember)
	erin := newUser(t, fixture.pool, "erin", authctx.RoleMember)
	joinSpace(t, fixture.svc, fixture.owner, fixture.spaceID, dana, erin)
	older := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "who has the ladder? " + mentionOf(fixture.bea)})
	newer := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "found it"})
	theirs := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "mine"})
	fixture.react(fixture.ada, theirs, "👍")
	// Her own reaction alone makes no card.
	fixture.react(fixture.ada, newer, "👍")
	fixture.expectReactionCards()

	now := time.Now()
	fixture.react(fixture.bea, older, "🎉")
	fixture.react(fixture.casey, older, "👀")
	fixture.react(fixture.owner, older, "👀")
	fixture.react(dana, older, "🎉")
	fixture.react(erin, older, "🔥")
	fixture.react(fixture.ada, older, "🔥")
	fixture.reactedAt(older, fixture.beaID, now.Add(-5*time.Hour))
	fixture.reactedAt(older, fixture.caseyID, now.Add(-4*time.Hour))
	fixture.reactedAt(older, authctx.UserID(fixture.owner), now.Add(-3*time.Hour))
	fixture.reactedAt(older, authctx.UserID(dana), now.Add(-2*time.Hour))
	fixture.reactedAt(older, authctx.UserID(erin), now.Add(-1*time.Hour))
	fixture.react(fixture.bea, newer, "👍")

	cards := fixture.expectReactionCards(newer, older)
	card := cards[1]
	// 🎉 and 👀 have two each, 🎉 the newer (dana's); 🔥 is erin's alone,
	// ada's own left out.
	if got := groupsOf(card); got != "🎉:2 👀:2 🔥:1" {
		t.Errorf("groups = %q", got)
	}
	if got := strings.Join(card.Reactions[0].UserIds, " "); got != fixture.beaID+" "+authctx.UserID(dana) {
		t.Errorf("🎉 people = %q, want in the order they reacted", got)
	}
	if card.ReactorCount != 5 {
		t.Errorf("reactor_count = %d, want 5", card.ReactorCount)
	}
	var reactors []string
	for _, reactor := range card.Reactors {
		reactors = append(reactors, reactor.Username)
	}
	if got := strings.Join(reactors, " "); got != "erin dana owner" {
		t.Errorf("reactors = %q, want the three newest", got)
	}
	if got := card.LatestAt.AsTime(); got.Sub(now.Add(-time.Hour)).Abs() > time.Millisecond {
		t.Errorf("latest_at = %v, want erin's reaction", got)
	}
	if card.SpaceId != fixture.spaceID || card.ChannelId != fixture.channelID || card.ThreadRootId != "" {
		t.Errorf("place = %q %q %q", card.SpaceId, card.ChannelId, card.ThreadRootId)
	}
	if card.Preview != "who has the ladder? @bea" {
		t.Errorf("preview = %q, want the mention under its name", card.Preview)
	}
	// A second reaction from one person counts them once.
	if cards[0].ReactorCount != 1 || groupsOf(cards[0]) != "👍:1" {
		t.Errorf("newer card: %d reactors, %q", cards[0].ReactorCount, groupsOf(cards[0]))
	}
	fixture.react(fixture.bea, newer, "🎉")
	if got := fixture.expectReactionCards(newer, older)[0]; got.ReactorCount != 1 || len(got.Reactors) != 1 || groupsOf(got) != "🎉:1 👍:1" {
		t.Errorf("newer card after a second emoji: %d reactors, %q", got.ReactorCount, groupsOf(got))
	}

	// A newer reaction on the older message moves its card up.
	fixture.react(fixture.casey, older, "🔥")
	fixture.expectReactionCards(older, newer)
}

// A card needs a reaction from the last 30 days; once it has one, it
// shows the older ones too.
func TestReactionCardsThirtyDays(t *testing.T) {
	fixture := newCardsFixture(t)
	message := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "porch light"})
	fixture.react(fixture.bea, message, "👍")
	fixture.reactedAt(message, fixture.beaID, time.Now().Add(-31*24*time.Hour))
	fixture.expectReactionCards()

	fixture.react(fixture.casey, message, "🔥")
	card := fixture.expectReactionCards(message)[0]
	if card.ReactorCount != 2 || groupsOf(card) != "🔥:1 👍:1" {
		t.Errorf("card: %d reactors, %q", card.ReactorCount, groupsOf(card))
	}
}

// The tab lists the 50 messages with the newest reactions.
func TestReactionCardsFifty(t *testing.T) {
	fixture := newCardsFixture(t)
	start := time.Now().Add(-time.Hour)
	var messages []*chatv1.Message
	for index := range 51 {
		message := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: fmt.Sprintf("note %d", index)})
		fixture.react(fixture.bea, message, "👍")
		fixture.reactedAt(message, fixture.beaID, start.Add(time.Duration(index)*time.Minute))
		messages = append(messages, message)
	}
	var want []*chatv1.Message
	for index := 50; index >= 1; index-- {
		want = append(want, messages[index])
	}
	fixture.expectReactionCards(want...)
}

// Left out: a message in a muted channel, space or thread, in a channel
// she left, and a deleted one.
func TestReactionCardsLeaveOut(t *testing.T) {
	fixture := newCardsFixture(t)
	root := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "ladder thread"})
	reply := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "on it", ThreadRootId: root.Id})
	inChannel := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "hello porch"})
	inDM := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	private, err := fixture.svc.CreateChannel(fixture.owner, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: fixture.spaceID, Name: "back-room", Private: true}))
	if err != nil {
		t.Fatal(err)
	}
	privateID := private.Msg.Channel.Id
	if _, err := fixture.svc.AddChannelMembers(fixture.owner, connect.NewRequest(&chatv1.AddChannelMembersRequest{ChannelId: privateID, UserIds: []string{fixture.adaID, fixture.beaID}})); err != nil {
		t.Fatal(err)
	}
	inPrivate := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: privateID, Content: "quiet"})
	gone := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "oops"})
	for _, message := range []*chatv1.Message{reply, inChannel, inDM, inPrivate, gone} {
		fixture.react(fixture.bea, message, "👍")
	}
	cards := fixture.expectReactionCards(gone, inPrivate, inDM, inChannel, reply)
	if card := cards[2]; card.SpaceId != "" || card.ChannelId != fixture.dm {
		t.Errorf("direct message card: space %q, channel %q", card.SpaceId, card.ChannelId)
	}
	if card := cards[4]; card.ThreadRootId != root.Id || card.SpaceId != fixture.spaceID {
		t.Errorf("reply card: thread %q, space %q", card.ThreadRootId, card.SpaceId)
	}

	if _, err := fixture.svc.DeleteMessage(fixture.ada, connect.NewRequest(&chatv1.DeleteMessageRequest{MessageId: gone.Id})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReactionCards(inPrivate, inDM, inChannel, reply)

	if _, err := fixture.svc.LeaveChannel(fixture.ada, connect.NewRequest(&chatv1.LeaveChannelRequest{ChannelId: privateID})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReactionCards(inDM, inChannel, reply)

	if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReactionCards(inDM, inChannel)
	if _, err := fixture.svc.SetThreadMuted(fixture.ada, connect.NewRequest(&chatv1.SetThreadMutedRequest{MessageId: root.Id, Muted: false})); err != nil {
		t.Fatal(err)
	}

	if _, err := fixture.svc.SetChannelMuted(fixture.ada, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: fixture.channelID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReactionCards(inDM)
	if _, err := fixture.svc.SetChannelMuted(fixture.ada, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: fixture.channelID, Muted: false})); err != nil {
		t.Fatal(err)
	}

	if _, err := fixture.svc.SetSpaceMuted(fixture.ada, connect.NewRequest(&chatv1.SetSpaceMutedRequest{SpaceId: fixture.spaceID, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReactionCards(inDM)
	if _, err := fixture.svc.SetChannelMuted(fixture.ada, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: fixture.dm, Muted: true})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReactionCards()
	if _, err := fixture.svc.SetChannelMuted(fixture.ada, connect.NewRequest(&chatv1.SetChannelMutedRequest{ChannelId: fixture.dm, Muted: false})); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.SetSpaceMuted(fixture.ada, connect.NewRequest(&chatv1.SetSpaceMutedRequest{SpaceId: fixture.spaceID, Muted: false})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReactionCards(inDM, inChannel, reply)

	// Out of the space, its channels' cards go; the conversation stays.
	if _, err := fixture.svc.KickMember(fixture.owner, connect.NewRequest(&chatv1.KickMemberRequest{SpaceId: fixture.spaceID, UserId: fixture.adaID})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReactionCards(inDM)
}

// A token needs both reads, as for the other tabs.
func TestReactionCardsToken(t *testing.T) {
	fixture := newCardsFixture(t)
	message := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "porch light"})
	fixture.react(fixture.bea, message, "👍")
	res, err := fixture.svc.ListReactionCards(fixture.asToken(authctx.ActivityRead, authctx.MessagesRead, authctx.DMsRead), connect.NewRequest(&chatv1.ListReactionCardsRequest{}))
	if err != nil || len(res.Msg.Cards) != 1 {
		t.Fatalf("with both reads: %v", err)
	}
	for _, grants := range [][]authctx.Action{
		{authctx.ActivityRead, authctx.MessagesRead},
		{authctx.ActivityRead, authctx.DMsRead},
	} {
		if _, err := fixture.svc.ListReactionCards(fixture.asToken(grants...), connect.NewRequest(&chatv1.ListReactionCardsRequest{})); code(err) != connect.CodePermissionDenied {
			t.Errorf("reaction cards with %v: %v", grants, err)
		}
	}
}

// Someone ada blocked counts for nothing, as in Activity: not in a
// card's reactions, reactors or count, and a card only they reacted to
// is gone, with any card in a conversation they are in, even one
// someone else reacted to. Unblocking
// brings it all back.
func TestReactionCardsLeaveOutBlocked(t *testing.T) {
	fixture := newCardsFixture(t)
	both := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "porch light"})
	onlyBea := fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "ladder"})
	inDM := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: fixture.dm, Content: "psst"})
	fixture.react(fixture.bea, inDM, "👍")
	group := openDM(t, fixture.svc, fixture.ada, fixture.beaID, fixture.caseyID).Channel.Id
	inGroup := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: group, Content: "all three"})
	fixture.react(fixture.casey, inGroup, "👀")
	fixture.react(fixture.casey, both, "🔥")
	fixture.react(fixture.bea, onlyBea, "👍")
	fixture.react(fixture.bea, both, "👍")
	fixture.react(fixture.bea, both, "🔥")
	card := fixture.expectReactionCards(both, onlyBea, inGroup, inDM)[0]
	if card.ReactorCount != 2 || groupsOf(card) != "🔥:2 👍:1" || card.Reactors[0].Id != fixture.beaID {
		t.Fatalf("before the block: %d reactors, %q", card.ReactorCount, groupsOf(card))
	}

	if _, err := fixture.svc.BlockUser(fixture.ada, connect.NewRequest(&chatv1.BlockUserRequest{UserId: fixture.beaID})); err != nil {
		t.Fatal(err)
	}
	card = fixture.expectReactionCards(both)[0]
	if card.ReactorCount != 1 || len(card.Reactors) != 1 || card.Reactors[0].Id != fixture.caseyID || groupsOf(card) != "🔥:1" {
		t.Errorf("after the block: %d reactors, %q", card.ReactorCount, groupsOf(card))
	}
	if got := strings.Join(card.Reactions[0].UserIds, " "); got != fixture.caseyID {
		t.Errorf("🔥 people = %q, want casey alone", got)
	}
	// Bea's later reactions on both moved nothing: casey's is its time.
	fixture.reactedAt(both, fixture.caseyID, time.Now().Add(-time.Hour))
	if got := fixture.expectReactionCards(both)[0].LatestAt.AsTime(); time.Since(got) < 59*time.Minute {
		t.Errorf("latest_at = %v, want casey's reaction", got)
	}

	if _, err := fixture.svc.UnblockUser(fixture.ada, connect.NewRequest(&chatv1.UnblockUserRequest{UserId: fixture.beaID})); err != nil {
		t.Fatal(err)
	}
	fixture.expectReactionCards(both, onlyBea, inGroup, inDM)
}
