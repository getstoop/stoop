package mcptools

import (
	"context"
	"strconv"
	"strings"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type createPollInput struct {
	ChannelID string   `json:"channel_id" jsonschema:"Where to post: a channel's id from list_channels, or a conversation's id from list_direct_messages or open_direct_message."`
	Question  string   `json:"question" jsonschema:"The question, 1 to 200 characters on one line."`
	Options   []string `json:"options" jsonschema:"The choices, in the order to show them: 2 to 10, each 1 to 80 characters on one line, no two the same ignoring case."`
	Multiple  bool     `json:"multiple,omitempty" jsonschema:"Optional: true lets a person choose several options; by default each chooses one."`
}

func registerCreatePoll(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "create_poll",
		Description: "Posts a poll as the token's account in a channel or direct message: a question with options " +
			"that the people there vote on by name. They will see it as a new message. Each call posts another poll.",
		Annotations: writes("Create a poll", false),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input createPollInput) (*mcp.CallToolResult, any, error) {
		if input.ChannelID == "" {
			return toolError("channel_id is required: take it from list_channels, list_direct_messages or open_direct_message."), nil, nil
		}
		if strings.TrimSpace(input.Question) == "" {
			return toolError("question is empty: write the poll's question."), nil, nil
		}
		filled := 0
		for _, option := range input.Options {
			if strings.TrimSpace(option) != "" {
				filled++
			}
		}
		if filled < 2 {
			return toolError(`options needs at least two non-empty choices, such as ["Friday", "Saturday"].`), nil, nil
		}
		resp, err := clients.Chat.CreatePoll(ctx, connect.NewRequest(&chatv1.CreatePollRequest{
			ChannelId: input.ChannelID,
			Question:  input.Question,
			Options:   input.Options,
			Multiple:  input.Multiple,
		}))
		if err != nil && refused(err) {
			return apiError(err), nil, nil
		}
		if err != nil {
			return toolError(describeAPIError(err) + " The poll may or may not have been posted: read the channel " +
				"(read_channel with this channel_id) to check before trying again."), nil, nil
		}
		return textResult(formatPollPosted(resp.Msg.GetMessage())), nil, nil
	})
}

func formatPollPosted(message *chatv1.Message) string {
	poll := message.GetEvent().GetPoll()
	if poll == nil {
		return lines("Poll posted.", field("Id", message.GetId()), "The server sent no details: read the channel to see it.")
	}
	out := []string{
		"Poll posted.",
		field("Id", message.GetId()),
		field("Channel", message.GetChannelId()),
		field("Question", poll.GetQuestion()),
		field("Choices", pollChoices(poll)),
	}
	for _, option := range poll.GetOptions() {
		out = append(out, field("Option "+strconv.Itoa(int(option.GetId())), option.GetText()))
	}
	return lines(out...)
}
