package mcptools

import (
	"context"
	"slices"
	"strconv"
	"strings"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type addReactionInput struct {
	MessageID string `json:"message_id" jsonschema:"The message's id, as the tools that read messages give it."`
	Emoji     string `json:"emoji" jsonschema:"One emoji as its Unicode character, fully qualified as the app shows it, such as 👍, 👍🏽 or ❤️ with its variation selector: a different byte sequence or skin tone makes a separate reaction; or a custom emoji of the server by its name, such as :party_time:. A standard emoji's name like :thumbsup: is refused."`
}

func registerAddReaction(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "add_reaction",
		Description: "Adds an emoji reaction to a message as the token's account; everyone who can read " +
			"the message will see it. If the account had already reacted with that emoji, the call takes it off " +
			"and puts it straight back.",
		Annotations: writes("Add a reaction", true),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input addReactionInput) (*mcp.CallToolResult, any, error) {
		if input.MessageID == "" {
			return toolError("message_id is required: take it from the tools that read messages."), nil, nil
		}
		if input.Emoji == "" {
			return toolError("emoji is required: one emoji character, such as 👍."), nil, nil
		}
		emoji, problem, err := reactionEmoji(ctx, clients, input.Emoji)
		if err != nil {
			return apiError(err), nil, nil
		}
		if problem != "" {
			return toolError(problem), nil, nil
		}
		me, err := clients.Auth.GetMe(ctx, connect.NewRequest(&authv1.GetMeRequest{}))
		if err != nil {
			return apiError(err), nil, nil
		}
		myID := me.Msg.GetUser().GetId()
		if myID == "" {
			return toolError("The account could not be identified, so no reaction was sent; nothing changed."), nil, nil
		}
		toggle := func() (*chatv1.Message, error) {
			resp, err := clients.Chat.ToggleReaction(ctx, connect.NewRequest(&chatv1.ToggleReactionRequest{
				MessageId: input.MessageID, Emoji: emoji,
			}))
			if err != nil {
				return nil, err
			}
			return resp.Msg.GetMessage(), nil
		}

		// The only call is a toggle: if it took an existing reaction off,
		// toggle once more to put it back.
		message, err := toggle()
		if err != nil {
			return apiError(err), nil, nil
		}
		if message == nil {
			return toolError(unknownReactionState), nil, nil
		}
		if reactors := reactorsOf(message, emoji); slices.Contains(reactors, myID) {
			return textResult(formatReaction("Reaction added.", message.GetId(), emoji, len(reactors))), nil, nil
		}
		message, err = toggle()
		if err != nil && refused(err) {
			return toolError("The reaction is now off: it was already there, the server only toggles, so the call " +
				"took it off, and putting it back failed. " + describeAPIError(err)), nil, nil
		}
		if err != nil {
			return toolError("The reaction was already there and the call took it off; putting it back may or may not " +
				"have been saved. " + describeAPIError(err) + " Read the message to check before trying again."), nil, nil
		}
		if message == nil {
			return toolError(unknownReactionState), nil, nil
		}
		reactors := reactorsOf(message, emoji)
		if !slices.Contains(reactors, myID) {
			return toolError("The reaction is now off: the call took it off and toggling it back left it off, " +
				"perhaps because the account changed it at the same moment. Call add_reaction again."), nil, nil
		}
		return textResult(formatReaction("The reaction was already there; it is left in place.", message.GetId(), emoji, len(reactors))), nil, nil
	})
}

// reactionEmoji is what to toggle for emoji: a :name: as its custom
// emoji's token, <%ID:name>, from the server's list, or problem when the
// server has no emoji by that name; anything else as given.
func reactionEmoji(ctx context.Context, clients Clients, emoji string) (toggle, problem string, err error) {
	if len(emoji) < len("::")+1 || !strings.HasPrefix(emoji, ":") || !strings.HasSuffix(emoji, ":") {
		return emoji, "", nil
	}
	name := emoji[1 : len(emoji)-1]
	list, err := clients.Chat.ListCustomEmoji(ctx, connect.NewRequest(&chatv1.ListCustomEmojiRequest{}))
	if err != nil {
		return "", "", err
	}
	for _, custom := range list.Msg.GetEmoji() {
		if custom.GetName() == name {
			return "<%" + custom.GetId() + ":" + name + ">", "", nil
		}
	}
	return "", "This server has no custom emoji called " + emoji + ", so no reaction was sent. " +
		"For a standard emoji, send its character, such as 👍.", nil
}

// unknownReactionState is the answer when the server saved a toggle but
// did not send the message back.
const unknownReactionState = "The server saved the reaction change but did not send the message back, " +
	"so whether the reaction is on is not known. Read the message to check."

// refused is an error the server answered with a refusal, so the call
// changed nothing. A timeout or lost answer may come after a save.
func refused(err error) bool {
	switch connect.CodeOf(err) {
	case connect.CodeUnauthenticated, connect.CodePermissionDenied, connect.CodeNotFound,
		connect.CodeInvalidArgument, connect.CodeFailedPrecondition, connect.CodeResourceExhausted:
		return true
	}
	return false
}

// reactorsOf is who reacted to message with emoji, in the order they did.
func reactorsOf(message *chatv1.Message, emoji string) []string {
	for _, reaction := range message.GetReactions() {
		if reaction.GetEmoji() == emoji {
			return reaction.GetUserIds()
		}
	}
	return nil
}

func formatReaction(headline, messageID, emoji string, count int) string {
	return lines(
		headline,
		field("Message", messageID),
		field("Emoji", emojiWords(emoji)),
		field("People with this reaction", strconv.Itoa(count)),
	)
}
