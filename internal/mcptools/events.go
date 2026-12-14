package mcptools

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

type createEventInput struct {
	ChannelID      string `json:"channel_id" jsonschema:"A text channel's id from list_channels. Not a direct message or a voice channel."`
	Title          string `json:"title" jsonschema:"The event's title, 1 to 80 characters on one line."`
	Details        string `json:"details,omitempty" jsonschema:"Optional: more about it, up to 500 characters; line breaks are kept."`
	StartsAt       string `json:"starts_at" jsonschema:"When it starts, as RFC 3339 with an offset: 2026-12-19T14:00:00-05:00. Use the offset the asker's time zone has on that date (it can differ from today's across a clock change), and ask them for their zone if you do not know it. After now and at most a year ahead; rounded down to the minute."`
	EndsAt         string `json:"ends_at,omitempty" jsonschema:"Optional: when it ends, in the same form as starts_at, with the offset for its own date. After the start and at most 7 days after it; without one it is treated as an hour long."`
	Address        string `json:"address,omitempty" jsonschema:"Where it happens in person, up to 120 characters on one line. Give exactly one of address, link and voice_channel_id."`
	Link           string `json:"link,omitempty" jsonschema:"Where it happens online: a web address starting http:// or https://, up to 500 characters. Give exactly one of address, link and voice_channel_id."`
	VoiceChannelID string `json:"voice_channel_id,omitempty" jsonschema:"Where it happens in Stoop: a voice channel's id from list_channels, in the same space. Give exactly one of address, link and voice_channel_id."`
}

func registerCreateEvent(server *mcp.Server, clients Clients) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "create_event",
		Description: "Posts an event card as the token's account in a text channel of a space: a title, a start, an " +
			"optional end, a place and optional details. Everyone in the channel sees it and can answer Going or " +
			"Can't go, and the account is marked Going. At the start the server posts a line in the channel and " +
			"alerts everyone going. Each call posts another event.",
		Annotations: writes("Create an event", false),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input createEventInput) (*mcp.CallToolResult, any, error) {
		if input.ChannelID == "" {
			return toolError("channel_id is required: take a text channel's id from list_channels."), nil, nil
		}
		if strings.TrimSpace(input.Title) == "" {
			return toolError("title is empty: write the event's title."), nil, nil
		}
		startsAt, err := parseInstant(input.StartsAt)
		if err != nil {
			return toolError("starts_at must be RFC 3339 with an offset, such as 2026-12-19T14:00:00-05:00."), nil, nil
		}
		request := &chatv1.CreateEventRequest{
			ChannelId: input.ChannelID,
			Title:     input.Title,
			Details:   input.Details,
			StartsAt:  timestamppb.New(startsAt),
		}
		if input.EndsAt != "" {
			endsAt, endErr := parseInstant(input.EndsAt)
			if endErr != nil {
				return toolError("ends_at must be RFC 3339 with an offset, such as 2026-12-19T16:00:00-05:00, or left out."), nil, nil
			}
			request.EndsAt = timestamppb.New(endsAt)
		}
		place, ok := requestedPlace(input)
		if !ok {
			return toolError("Give exactly one place: address (in person), link (online) or voice_channel_id (a voice channel from list_channels)."), nil, nil
		}
		request.Place = place
		resp, err := clients.Chat.CreateEvent(ctx, connect.NewRequest(request))
		if err != nil && refused(err) {
			return apiError(err), nil, nil
		}
		if err != nil {
			return toolError(describeAPIError(err) + " The event may or may not have been posted: read the channel " +
				"(read_channel with this channel_id) to check before trying again."), nil, nil
		}
		return textResult(formatEventPosted(resp.Msg.GetMessage())), nil, nil
	})
}

// parseInstant reads an RFC 3339 instant, which may write T and Z in
// lower case. Upper-casing is safe: a valid instant holds no other letter.
func parseInstant(value string) (time.Time, error) {
	return time.Parse(time.RFC3339, strings.ToUpper(value))
}

// requestedPlace is the one place the input names, or false when it
// names none or more than one.
func requestedPlace(input createEventInput) (*chatv1.EventPlace, bool) {
	var places []*chatv1.EventPlace
	if address := strings.TrimSpace(input.Address); address != "" {
		places = append(places, &chatv1.EventPlace{Kind: &chatv1.EventPlace_Address{Address: address}})
	}
	if link := strings.TrimSpace(input.Link); link != "" {
		places = append(places, &chatv1.EventPlace{Kind: &chatv1.EventPlace_Link{Link: link}})
	}
	if voice := strings.TrimSpace(input.VoiceChannelID); voice != "" {
		places = append(places, &chatv1.EventPlace{Kind: &chatv1.EventPlace_VoiceChannelId{VoiceChannelId: voice}})
	}
	if len(places) != 1 {
		return nil, false
	}
	return places[0], true
}

func formatEventPosted(message *chatv1.Message) string {
	card := message.GetEvent().GetScheduledEvent()
	return lines(
		"Event posted.",
		field("Id", message.GetId()),
		field("Channel", message.GetChannelId()),
		field("Title", card.GetTitle()),
		field("Starts", formatTime(card.GetStartsAt())),
		field("Ends", formatTime(card.GetEndsAt())),
		field("Place", placeName(card.GetPlace())),
	)
}
