package chat_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

// An emoji the server never had.
const unknownEmojiID = "0192f3a4-7b1c-7d2e-9f00-3c4d5e6f7a8d"

func emojiToken(id, name string) string { return "<%" + id + ":" + name + ">" }

// emojiChannel is the fixture with a space the admin owns and its first
// channel's id.
func (fixture emojiFixture) emojiChannel(t *testing.T) string {
	t.Helper()
	space, err := fixture.svc.CreateSpace(fixture.admin, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	return space.Msg.DefaultChannel.Id
}

func (fixture emojiFixture) send(t *testing.T, channelID, content string) *chatv1.Message {
	t.Helper()
	res, err := fixture.svc.SendMessage(fixture.admin, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: content}))
	if err != nil {
		t.Fatalf("send %q: %v", content, err)
	}
	return res.Msg.Message
}

func (fixture emojiFixture) toggle(person context.Context, messageID, emoji string) (*chatv1.Message, error) {
	res, err := fixture.svc.ToggleReaction(person, connect.NewRequest(&chatv1.ToggleReactionRequest{MessageId: messageID, Emoji: emoji}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Message, nil
}

// A kept token carries the emoji's own name whatever the sender wrote;
// one for no emoji, or in code, is saved as :name: text. A spoiler and a
// link's words keep it.
func TestCustomEmojiTokensAreChecked(t *testing.T) {
	fixture := newEmojiFixture(t)
	party, err := fixture.add(fixture.admin, "party_time", "png")
	if err != nil {
		t.Fatal(err)
	}
	channelID := fixture.emojiChannel(t)
	kept := emojiToken(party.Id, "party_time")
	cases := []struct{ written, want string }{
		{"hi " + emojiToken(party.Id, "wrong"), "hi " + kept},
		{"hi " + emojiToken(unknownEmojiID, "ghost"), "hi :ghost:"},
		{"`" + emojiToken(party.Id, "party_time") + "`", "`:party_time:`"},
		{"||" + kept + "||", "||" + kept + "||"},
		{"[go " + kept + "](https://x.example)", "[go " + kept + "](https://x.example)"},
	}
	for _, tc := range cases {
		if got := fixture.send(t, channelID, tc.written).Content; got != tc.want {
			t.Errorf("sent %q, stored %q, want %q", tc.written, got, tc.want)
		}
	}
}

// Previews read a token as :name:, and search finds the message by it.
func TestCustomEmojiInPreviewsAndSearch(t *testing.T) {
	fixture := newEmojiFixture(t)
	party, err := fixture.add(fixture.admin, "party_time", "png")
	if err != nil {
		t.Fatal(err)
	}
	channelID := fixture.emojiChannel(t)
	root := fixture.send(t, channelID, "done "+emojiToken(party.Id, "party_time"))
	reply, err := fixture.svc.SendMessage(fixture.admin, connect.NewRequest(&chatv1.SendMessageRequest{
		ChannelId: channelID, Content: "yes", ReplyToMessageId: root.Id,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if got := reply.Msg.Message.ReplyTo.GetPreview(); got != "done :party_time:" {
		t.Errorf("reply quote = %q, want %q", got, "done :party_time:")
	}
	for _, query := range []string{"party_time", ":party_time:", "party"} {
		found, err := fixture.svc.SearchMessages(fixture.admin, connect.NewRequest(&chatv1.SearchMessagesRequest{
			Scope: &chatv1.SearchMessagesRequest_SpaceId{SpaceId: fixture.spaceOf(t, channelID)}, Query: query,
		}))
		if err != nil {
			t.Fatalf("search %q: %v", query, err)
		}
		if len(found.Msg.Messages) != 1 || found.Msg.Messages[0].Id != root.Id {
			t.Errorf("search %q found %d messages, want the one with the emoji", query, len(found.Msg.Messages))
		}
	}
}

func (fixture emojiFixture) spaceOf(t *testing.T, channelID string) string {
	t.Helper()
	var spaceID string
	if err := fixture.pool.QueryRow(context.Background(), "SELECT space_id FROM channels WHERE id = $1", channelID).Scan(&spaceID); err != nil {
		t.Fatal(err)
	}
	return spaceID
}

// A reaction may be a custom emoji's token, stored with the emoji's own
// name; one for no emoji is refused; removing the emoji removes its
// reactions, and a toggle after that is refused.
func TestCustomEmojiReactions(t *testing.T) {
	fixture := newEmojiFixture(t)
	party, err := fixture.add(fixture.admin, "party_time", "png")
	if err != nil {
		t.Fatal(err)
	}
	channelID := fixture.emojiChannel(t)
	message := fixture.send(t, channelID, "hello")
	kept := emojiToken(party.Id, "party_time")

	if _, err := fixture.toggle(fixture.admin, message.Id, emojiToken(party.Id, "wrong")); err != nil {
		t.Fatal(err)
	}
	reacted, err := fixture.toggle(fixture.admin, message.Id, "👍")
	if err != nil {
		t.Fatal(err)
	}
	var emoji []string
	for _, reaction := range reacted.Reactions {
		emoji = append(emoji, reaction.Emoji)
	}
	if len(emoji) != 2 || emoji[0] != kept || emoji[1] != "👍" {
		t.Errorf("reactions = %q, want the token with its own name, then 👍", emoji)
	}
	// The same emoji by its right name is the same reaction: off again.
	if reacted, err = fixture.toggle(fixture.admin, message.Id, kept); err != nil || len(reacted.Reactions) != 1 {
		t.Fatalf("toggling the token off: %v, %d reactions", err, len(reacted.GetReactions()))
	}
	if _, err := fixture.toggle(fixture.admin, message.Id, emojiToken(unknownEmojiID, "ghost")); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("an unknown emoji: %v, want NotFound", err)
	}
	for _, refused := range []string{":party_time:", kept + " ", "<@u:" + unknownEmojiID + ":casey>"} {
		if _, err := fixture.toggle(fixture.admin, message.Id, refused); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("reacting %q: %v, want InvalidArgument", refused, err)
		}
	}

	if _, err := fixture.toggle(fixture.admin, message.Id, kept); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.RemoveCustomEmoji(fixture.admin, connect.NewRequest(&chatv1.RemoveCustomEmojiRequest{Id: party.Id})); err != nil {
		t.Fatal(err)
	}
	var left int
	if err := fixture.pool.QueryRow(context.Background(), "SELECT count(*) FROM message_reactions WHERE message_id = $1 AND emoji <> '👍'", message.Id).Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 0 {
		t.Errorf("%d reactions with the removed emoji are left", left)
	}
	if _, err := fixture.toggle(fixture.admin, message.Id, kept); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("reacting with a removed emoji: %v, want NotFound", err)
	}
}

// A toggle that meets the emoji's removal mid-way waits for it and then
// finds the emoji gone, whether the reaction was there or not, and leaves
// no reaction with it.
func TestCustomEmojiToggleRacingRemoval(t *testing.T) {
	for _, present := range []bool{false, true} {
		fixture := newEmojiFixture(t)
		party, err := fixture.add(fixture.admin, "party_time", "png")
		if err != nil {
			t.Fatal(err)
		}
		message := fixture.send(t, fixture.emojiChannel(t), "hello")
		kept := emojiToken(party.Id, "party_time")
		if present {
			if _, err := fixture.toggle(fixture.admin, message.Id, kept); err != nil {
				t.Fatal(err)
			}
		}
		ctx := context.Background()
		removal, err := fixture.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := removal.Exec(ctx, "DELETE FROM custom_emoji WHERE id = $1", party.Id); err != nil {
			t.Fatal(err)
		}
		toggled := make(chan error, 1)
		go func() {
			_, err := fixture.toggle(fixture.admin, message.Id, kept)
			toggled <- err
		}()
		fixture.waitForLockWaiter(t)
		if err := removal.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		if err := <-toggled; connect.CodeOf(err) != connect.CodeNotFound {
			t.Errorf("present %v: the toggle answered %v, want NotFound", present, err)
		}
		var left int
		if err := fixture.pool.QueryRow(ctx, "SELECT count(*) FROM message_reactions WHERE message_id = $1", message.Id).Scan(&left); err != nil {
			t.Fatal(err)
		}
		if left != 0 {
			t.Errorf("present %v: %d reactions are left", present, left)
		}
	}
}

// waitForLockWaiter waits until a backend of the test's database waits
// on a lock: the toggle has reached the row the removal holds.
func (fixture emojiFixture) waitForLockWaiter(t *testing.T) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		var waiting int
		if err := fixture.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting > 0 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the toggle never waited on the removal")
		}
		time.Sleep(5 * time.Millisecond)
	}
}
