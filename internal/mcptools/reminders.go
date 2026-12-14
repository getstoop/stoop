package mcptools

import (
	"context"
	"regexp"
	"strings"
	"time"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type createReminderInput struct {
	ChannelID string `json:"channel_id" jsonschema:"Where the reminder will be posted: a channel's id from list_channels, or a conversation's id from list_direct_messages or open_direct_message."`
	Text      string `json:"text" jsonschema:"What the reminder says, 1 to 200 characters on one line. A mention token as find_member gives it (<@u:ID:handle>) alerts that person when the reminder is posted."`
	LocalTime string `json:"local_time" jsonschema:"When to post it, as a date and time on the wall clock of time_zone with no offset: 2026-12-02T09:00 (seconds may follow and are ignored). At least a minute and at most a year from now."`
	TimeZone  string `json:"time_zone" jsonschema:"The IANA time zone local_time is read in, such as America/New_York: the zone of the person asking. If you do not know it, ask them; do not assume UTC."`
}

// localTimeShape is a wall-clock reading as the server takes it.
var localTimeShape = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$`)

func registerCreateReminder(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "create_reminder",
		Description: "Sets a reminder as the token's account: at the given time the server posts the text in the channel " +
			"or direct message (never in a thread) as a reminder from the account. Everyone there sees it; in a channel " +
			"it alerts the people it mentions, in a direct message everyone in it. Until then only the account knows " +
			"of it, and these tools cannot list or cancel it, so set one only when asked. Each call sets another reminder.",
		Annotations: writes("Set a reminder", false),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input createReminderInput) (*mcp.CallToolResult, any, error) {
		if input.ChannelID == "" {
			return toolError("channel_id is required: take it from list_channels, list_direct_messages or open_direct_message."), nil, nil
		}
		if strings.TrimSpace(input.Text) == "" {
			return toolError("text is empty: write what the reminder should say."), nil, nil
		}
		if !validLocalTime(input.LocalTime) {
			return toolError("local_time must be a date and time with no offset, such as 2026-12-02T09:00 or 2026-12-02T09:00:00."), nil, nil
		}
		if strings.TrimSpace(input.TimeZone) == "" {
			return toolError("time_zone is required: the IANA zone of the person asking, such as America/New_York. Ask them if you do not know it."), nil, nil
		}
		resp, err := clients.Chat.CreateReminder(ctx, connect.NewRequest(&chatv1.CreateReminderRequest{
			ChannelId: input.ChannelID,
			Text:      input.Text,
			LocalTime: input.LocalTime,
			TimeZone:  input.TimeZone,
		}))
		if err != nil && refused(err) {
			return apiError(err), nil, nil
		}
		if err != nil {
			return toolError(describeAPIError(err) + " The reminder may or may not have been set, and it can't be " +
				"checked: nothing shows a waiting reminder until it is posted. Trying again may set a second one, so " +
				"tell the person instead."), nil, nil
		}
		return textResult(lines(
			"Reminder set.",
			field("Id", resp.Msg.GetId()),
			field("Channel", input.ChannelID),
			field("Posts at", formatTime(resp.Msg.GetRemindAt())),
			field("Local time", input.LocalTime+" "+input.TimeZone),
		)), nil, nil
	})
}

// validLocalTime is whether value is a real date and time in the shape
// 2026-12-02T09:00, with optional seconds.
func validLocalTime(value string) bool {
	if !localTimeShape.MatchString(value) {
		return false
	}
	_, err := time.Parse("2006-01-02T15:04:05"[:len(value)], value)
	return err == nil
}
