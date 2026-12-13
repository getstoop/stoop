package mcptools

import (
	"context"
	"slices"
	"strconv"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type addReactionInput struct {
	MessageID string `json:"message_id" jsonschema:"The message's id, as the tools that read messages give it."`
	Emoji     string `json:"emoji" jsonschema:"One emoji as its Unicode character, such as 👍 or 👍🏽 (a skin tone makes a different reaction). Names like :thumbsup: and custom emoji are refused."`
}

func registerAddReaction(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "add_reaction",
		Description: "Adds an emoji reaction to a message as the token's account; everyone who can read " +
			"the message will see it. A reaction already there is left as it is, never removed.",
		Annotations: writes("Add a reaction", true),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input addReactionInput) (*mcp.CallToolResult, any, error) {
		if input.MessageID == "" {
			return toolError("message_id is required: take it from the tools that read messages."), nil, nil
		}
		if input.Emoji == "" {
			return toolError("emoji is required: one emoji character, such as 👍."), nil, nil
		}
		me, err := clients.Auth.GetMe(ctx, connect.NewRequest(&authv1.GetMeRequest{}))
		if err != nil {
			return apiError(err), nil, nil
		}
		myID := me.Msg.GetUser().GetId()
		toggle := func() (*chatv1.Message, error) {
			resp, err := clients.Chat.ToggleReaction(ctx, connect.NewRequest(&chatv1.ToggleReactionRequest{
				MessageId: input.MessageID, Emoji: input.Emoji,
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
		if reactors := reactorsOf(message, input.Emoji); slices.Contains(reactors, myID) {
			return textResult(formatReaction("Reaction added.", message.GetId(), input.Emoji, len(reactors))), nil, nil
		}
		message, err = toggle()
		if err != nil {
			return toolError("The reaction was already there, and the server only toggles: the call took it off, " +
				"and putting it back failed. " + describeAPIError(err)), nil, nil
		}
		if message == nil {
			return toolError(unknownReactionState), nil, nil
		}
		reactors := reactorsOf(message, input.Emoji)
		if !slices.Contains(reactors, myID) {
			return toolError("The reaction was already there, and the server only toggles: the call took it off " +
				"and could not put it back."), nil, nil
		}
		return textResult(formatReaction("The reaction was already there; it is left in place.", message.GetId(), input.Emoji, len(reactors))), nil, nil
	})
}

// unknownReactionState is the answer when the server saved a toggle but
// did not send the message back.
const unknownReactionState = "The server saved the reaction change but did not send the message back, " +
	"so whether the reaction is on is not known. Read the message to check."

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
		field("Emoji", emoji),
		field("People with this reaction", strconv.Itoa(count)),
	)
}
