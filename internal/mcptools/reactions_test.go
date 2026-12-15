package mcptools

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

// reactionAuth answers GetMe as u1, the caller in these tests.
var reactionAuth = meAuth{me: &authv1.GetMeResponse{User: &authv1.User{Id: "u1", Username: "casey"}}}

// reactionChat toggles u1's reaction on m1 as the server does, starting
// from reactors; partyReactors have 🎉 on it. failAfter refuses every
// toggle past that many, stuckAfter lets every toggle past that many
// change nothing, savedAfter saves every toggle past that many and then
// answers it as timed out, and noMessage answers a toggle without the
// message.
type reactionChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	toggled       *received[*chatv1.ToggleReactionRequest]
	mu            *sync.Mutex
	reactors      *[]string
	partyReactors []string
	failAfter     int
	stuckAfter    int
	savedAfter    int
	noMessage     bool
}

func newReactionChat(reactors ...string) reactionChat {
	return reactionChat{
		toggled:       &received[*chatv1.ToggleReactionRequest]{},
		mu:            &sync.Mutex{},
		reactors:      &reactors,
		partyReactors: []string{"u7"},
		failAfter:     -1,
		stuckAfter:    -1,
		savedAfter:    -1,
	}
}

func (fake reactionChat) ToggleReaction(_ context.Context, req *connect.Request[chatv1.ToggleReactionRequest]) (*connect.Response[chatv1.ToggleReactionResponse], error) {
	fake.toggled.add(req.Msg)
	if fake.failAfter >= 0 && len(fake.toggled.all()) > fake.failAfter {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("this token isn't allowed to react"))
	}
	if req.Msg.GetMessageId() != "m1" {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("message not found"))
	}
	fake.mu.Lock()
	defer fake.mu.Unlock()
	// A stuck toggle stands for someone else's toggle at the same moment
	// undoing this one.
	stuck := fake.stuckAfter >= 0 && len(fake.toggled.all()) > fake.stuckAfter
	at := slices.Index(*fake.reactors, "u1")
	switch {
	case stuck:
	case at >= 0:
		*fake.reactors = slices.Delete(*fake.reactors, at, at+1)
	default:
		*fake.reactors = append(*fake.reactors, "u1")
	}
	if fake.savedAfter >= 0 && len(fake.toggled.all()) > fake.savedAfter {
		return nil, connect.NewError(connect.CodeDeadlineExceeded, errors.New("timed out"))
	}
	if fake.noMessage {
		return connect.NewResponse(&chatv1.ToggleReactionResponse{}), nil
	}
	message := &chatv1.Message{Id: "m1", Reactions: []*chatv1.Reaction{{Emoji: "🎉", UserIds: fake.partyReactors}}}
	if len(*fake.reactors) > 0 {
		message.Reactions = append(message.Reactions, &chatv1.Reaction{Emoji: req.Msg.GetEmoji(), UserIds: slices.Clone(*fake.reactors)})
	}
	return connect.NewResponse(&chatv1.ToggleReactionResponse{Message: message}), nil
}

func (fake reactionChat) wantToggles(t *testing.T, count int) {
	t.Helper()
	got := fake.toggled.all()
	if len(got) != count {
		t.Fatalf("toggled %d times, want %d", len(got), count)
	}
	want := &chatv1.ToggleReactionRequest{MessageId: "m1", Emoji: "👍🏽"}
	for _, request := range got {
		if !proto.Equal(request, want) {
			t.Errorf("toggled %v, want %v", request, want)
		}
	}
}

func TestAddReaction(t *testing.T) {
	fake := newReactionChat("u2")
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"}), `Reaction added.
Message: m1
Emoji: 👍🏽
People with this reaction: 2`)
	fake.wantToggles(t, 1)
}

// A reaction already there is toggled off and straight back on.
func TestAddReactionAlreadyThere(t *testing.T) {
	fake := newReactionChat("u1", "u2")
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"}), `The reaction was already there; it is left in place.
Message: m1
Emoji: 👍🏽
People with this reaction: 2`)
	fake.wantToggles(t, 2)
	if got := *fake.reactors; !slices.Contains(got, "u1") {
		t.Errorf("reactors %v lost u1", got)
	}
}

// The only reaction with that emoji, taken off: the group vanishes from
// the first answer, and the tool still puts it back.
func TestAddReactionAlreadyThereAlone(t *testing.T) {
	fake := newReactionChat("u1")
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"}), `The reaction was already there; it is left in place.
Message: m1
Emoji: 👍🏽
People with this reaction: 1`)
	fake.wantToggles(t, 2)
}

// A different emoji of the caller's own on the message is not this one.
func TestAddReactionBesideOwnOtherEmoji(t *testing.T) {
	fake := newReactionChat()
	fake.partyReactors = []string{"u7", "u1"}
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"}), `Reaction added.
Message: m1
Emoji: 👍🏽
People with this reaction: 1`)
	fake.wantToggles(t, 1)
}

// Without the caller's id the tool can't tell added from removed, so it
// sends nothing.
func TestAddReactionUnknownAccount(t *testing.T) {
	fake := newReactionChat("u1")
	nobody := meAuth{me: &authv1.GetMeResponse{User: &authv1.User{}}}
	tools := startHarness(t, fakes{Auth: nobody, Chat: fake}, Options{Write: true})

	got := tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"})
	if want := "The account could not be identified, so no reaction was sent; nothing changed."; !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	fake.wantToggles(t, 0)
}

// A put-back that leaves the reaction off says it is off.
func TestAddReactionPutBackLeftOff(t *testing.T) {
	fake := newReactionChat("u1")
	fake.stuckAfter = 1
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	got := tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"})
	want := "The reaction is now off: the call took it off and toggling it back left it off, " +
		"perhaps because the account changed it at the same moment. Call add_reaction again."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	fake.wantToggles(t, 2)
}

// A put-back that was saved but answered with a timeout is unknown, not off.
func TestAddReactionPutBackTimedOut(t *testing.T) {
	fake := newReactionChat("u1")
	fake.savedAfter = 1
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	got := tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"})
	want := "The reaction was already there and the call took it off; putting it back may or may not have been saved. " +
		"The call to the Stoop server was cancelled or timed out. Read the message to check before trying again."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	fake.wantToggles(t, 2)
	if got := *fake.reactors; !slices.Contains(got, "u1") {
		t.Errorf("reactors %v: the fake should have saved the put-back", got)
	}
}

func TestAddReactionPutBackFails(t *testing.T) {
	fake := newReactionChat("u1")
	fake.failAfter = 1
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	got := tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"})
	want := "The reaction is now off: it was already there, the server only toggles, so the call took it off, and putting it back failed. " +
		"Permission denied: this token isn't allowed to react."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}

func TestAddReactionNoMessageBack(t *testing.T) {
	fake := newReactionChat()
	fake.noMessage = true
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	got := tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"})
	if !got.IsError || got.Text != unknownReactionState {
		t.Errorf("got %+v", got)
	}
	fake.wantToggles(t, 1)
}

func TestAddReactionPermissionDenied(t *testing.T) {
	fake := newReactionChat()
	fake.failAfter = 0
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	got := tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": "👍🏽"})
	if want := "Permission denied: this token isn't allowed to react."; !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}

func TestAddReactionRefusesEmptyInput(t *testing.T) {
	fake := newReactionChat()
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})
	cases := []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"message_id": "", "emoji": "👍"}, "message_id is required: take it from the tools that read messages."},
		{map[string]any{"message_id": "m1", "emoji": ""}, "emoji is required: one emoji character, such as 👍."},
	}
	for _, tc := range cases {
		if got := tools.call(t, "add_reaction", tc.args); !got.IsError || got.Text != tc.want {
			t.Errorf("%v: got %+v, want error %q", tc.args, got, tc.want)
		}
	}
	fake.wantToggles(t, 0)
}

// emojiChat is reactionChat with the server's custom emoji listed.
type emojiChat struct{ reactionChat }

const partyEmojiToken = "<%0192f3a4-7b1c-7d2e-9f00-3c4d5e6f7a8c:party_time>"

func (emojiChat) ListCustomEmoji(context.Context, *connect.Request[chatv1.ListCustomEmojiRequest]) (*connect.Response[chatv1.ListCustomEmojiResponse], error) {
	return connect.NewResponse(&chatv1.ListCustomEmojiResponse{Emoji: []*chatv1.CustomEmoji{
		{Id: "0192f3a4-7b1c-7d2e-9f00-3c4d5e6f7a8c", Name: "party_time"},
	}}), nil
}

// A custom emoji goes by its :name: and is sent as its token.
func TestAddReactionCustomEmoji(t *testing.T) {
	fake := emojiChat{newReactionChat()}
	tools := startHarness(t, fakes{Auth: reactionAuth, Chat: fake}, Options{Write: true})

	wantText(t, tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": ":party_time:"}), `Reaction added.
Message: m1
Emoji: :party_time:
People with this reaction: 1`)
	if got := fake.toggled.all(); len(got) != 1 || got[0].GetEmoji() != partyEmojiToken {
		t.Errorf("toggled %v, want the emoji's token", got)
	}

	got := tools.call(t, "add_reaction", map[string]any{"message_id": "m1", "emoji": ":thumbsup:"})
	want := "This server has no custom emoji called :thumbsup:, so no reaction was sent. For a standard emoji, send its character, such as 👍."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	if got := fake.toggled.all(); len(got) != 1 {
		t.Errorf("toggled %d times, want the one before", len(got))
	}
}

func TestEmojiWords(t *testing.T) {
	for emoji, want := range map[string]string{
		partyEmojiToken: ":party_time:",
		"👍🏽":            "👍🏽",
		"<%short:x>":    "<%short:x>",
	} {
		if got := emojiWords(emoji); got != want {
			t.Errorf("emojiWords(%q) = %q, want %q", emoji, got, want)
		}
	}
}
