package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// Creating an event (docs/architecture/messaging.md → Events).

const (
	maxEventTitleLen   = 80
	maxEventDetailsLen = 500
	maxEventAddressLen = 120
	maxEventLinkLen    = 500
	// maxEventLength is the longest an event with an end may last.
	maxEventLength = 7 * 24 * time.Hour
	// maxUpcomingEvents is how many events that have not ended one
	// channel holds.
	maxUpcomingEvents = 50
)

var errEventChannel = errors.New("an event can only be created in a space's text channel")

// eventField is an InvalidArgument refusal about one field of an event.
func eventField(field, message string) error {
	return apierr.Field(connect.CodeInvalidArgument, field, errors.New(message))
}

// eventDraft is the event a request asks for, checked but for its voice
// room, which needs the channel.
type eventDraft struct {
	title    string
	details  string
	startsAt time.Time
	endsAt   *time.Time
	place    eventPlace
}

// requestedEvent is the event a request asks for at now, or why it is
// refused. It runs before the caller's access is known and reads nothing.
func requestedEvent(req *chatv1.CreateEventRequest, now time.Time) (eventDraft, error) {
	title, err := eventTitle(req.Title)
	if err != nil {
		return eventDraft{}, err
	}
	details, err := eventDetails(req.Details)
	if err != nil {
		return eventDraft{}, err
	}
	startsAt, endsAt, err := eventTimes(req.StartsAt, req.EndsAt, now)
	if err != nil {
		return eventDraft{}, err
	}
	place, err := requestedPlace(req.Place)
	if err != nil {
		return eventDraft{}, err
	}
	return eventDraft{title: title, details: details, startsAt: startsAt, endsAt: endsAt, place: place}, nil
}

// eventTitle is an event's title as stored: one line under a poll
// question's rules, 1 to maxEventTitleLen characters.
func eventTitle(raw string) (string, error) {
	title, err := pollLine(raw, "an event's title", maxEventTitleLen)
	if err != nil {
		return "", apierr.WithField(err, "title")
	}
	if title == "" {
		return "", eventField("title", "an event needs a title")
	}
	return title, nil
}

// eventDetails is an event's details as stored: trimmed, line breaks
// kept, at most maxEventDetailsLen characters, possibly empty.
func eventDetails(raw string) (string, error) {
	details := strings.TrimSpace(normaliseLineEndings(raw))
	if strings.ContainsRune(details, 0) {
		return "", eventField("details", "an event's details can't contain a NUL character")
	}
	if utf8.RuneCountInString(details) > maxEventDetailsLen {
		return "", eventField("details", fmt.Sprintf("an event's details can be at most %d characters", maxEventDetailsLen))
	}
	return details, nil
}

// eventTimes is an event's start and end as stored, each rounded down to
// the whole minute: a start after now and at most a year ahead, and an
// end, when one is given, after the start and at most maxEventLength
// after it.
func eventTimes(start, end *timestamppb.Timestamp, now time.Time) (time.Time, *time.Time, error) {
	if start == nil {
		return time.Time{}, nil, eventField("starts_at", "an event needs a start time")
	}
	// AsTime refuses nothing: an out-of-range timestamp would read as
	// some other instant.
	if start.CheckValid() != nil {
		return time.Time{}, nil, eventField("starts_at", "an event's start is not a real date and time")
	}
	startsAt := wholeMinute(start.AsTime())
	switch {
	case !startsAt.After(now):
		return time.Time{}, nil, eventField("starts_at", "an event must start in the future")
	case startsAt.After(yearAhead(now)):
		return time.Time{}, nil, eventField("starts_at", "an event can start at most a year from now")
	}
	if end == nil {
		return startsAt, nil, nil
	}
	if end.CheckValid() != nil {
		return time.Time{}, nil, eventField("ends_at", "an event's end is not a real date and time")
	}
	endsAt := wholeMinute(end.AsTime())
	if !endsAt.After(startsAt) {
		return time.Time{}, nil, eventField("ends_at", "an event must end after it starts")
	}
	if endsAt.Sub(startsAt) > maxEventLength {
		return time.Time{}, nil, eventField("ends_at", "an event can last at most 7 days")
	}
	return startsAt, &endsAt, nil
}

// requestedPlace is the one place a request names. A voice room is only
// known to be an id here; eventRoom checks the rest.
func requestedPlace(place *chatv1.EventPlace) (eventPlace, error) {
	switch kind := place.GetKind().(type) {
	case *chatv1.EventPlace_VoiceChannelId:
		// In the form the database gives ids back in: the id is compared
		// with stored ones and orders the row locks (lockEventChannels).
		roomID, err := uuid.Parse(kind.VoiceChannelId)
		if err != nil {
			return eventPlace{}, eventField("place.voice_channel_id", "choose a voice room for the event")
		}
		return eventPlace{VoiceChannelID: roomID.String()}, nil
	case *chatv1.EventPlace_Address:
		address, err := pollLine(kind.Address, "an event's place", maxEventAddressLen)
		if err != nil {
			return eventPlace{}, apierr.WithField(err, "place.address")
		}
		if address == "" {
			return eventPlace{}, eventField("place.address", "say where the event is")
		}
		return eventPlace{Address: address}, nil
	case *chatv1.EventPlace_Link:
		link, err := eventLink(kind.Link)
		if err != nil {
			return eventPlace{}, err
		}
		return eventPlace{Link: link}, nil
	}
	return eventPlace{}, eventField("place", "an event needs a place: a voice room, an address or a link")
}

// eventLink is an event's link as stored: trimmed, starting http:// or
// https://, naming a host, with no space, control character or
// invisible format character (a direction override, a zero-width
// character), and at most maxEventLinkLen characters.
func eventLink(raw string) (string, error) {
	link := strings.TrimSpace(raw)
	if utf8.RuneCountInString(link) > maxEventLinkLen {
		return "", eventField("place.link", fmt.Sprintf("an event's link can be at most %d characters", maxEventLinkLen))
	}
	refusal := eventField("place.link", "an event's link must be a web address starting with http:// or https://")
	if !strings.HasPrefix(link, "http://") && !strings.HasPrefix(link, "https://") {
		return "", refusal
	}
	if strings.ContainsFunc(link, func(char rune) bool {
		return unicode.IsSpace(char) || unicode.IsControl(char) || unicode.Is(unicode.Cf, char)
	}) {
		return "", refusal
	}
	parsed, err := url.Parse(link)
	if err != nil || parsed.Hostname() == "" {
		return "", refusal
	}
	return link, nil
}

// eventRoom refuses a voice room an event in channel may not name: one
// the caller cannot enter (not found, as any channel they cannot read),
// one that is not a voice channel of the same space, and a private one
// when the event's channel is public, since everyone who sees the event
// is offered the room.
func (s *Service) eventRoom(ctx context.Context, channel dbgen.Channel, roomID string) error {
	const field = "place.voice_channel_id"
	room, err := s.accessChannel(ctx, roomID)
	if err != nil {
		return apierr.WithField(err, field)
	}
	if !isVoice(room) || spaceOf(room) != spaceOf(channel) {
		return eventField(field, "an event's room must be a voice channel in the same space")
	}
	if room.Private && !channel.Private {
		return eventField(field, "an event in a public channel can't use a private voice room")
	}
	return nil
}

// CreateEvent posts an event's card in a space's text channel, where the
// caller may send a message, and marks them Going. Like a message the
// card becomes the channel's last message and counts as unread for
// everyone but its author. Nobody is alerted.
func (s *Service) CreateEvent(ctx context.Context, req *connect.Request[chatv1.CreateEventRequest]) (*connect.Response[chatv1.CreateEventResponse], error) {
	userID := authctx.UserID(ctx)
	now := time.Now()
	draft, err := requestedEvent(req.Msg, now)
	if err != nil {
		return nil, err
	}
	channel, participants, err := s.writableChannel(ctx, req.Msg.ChannelId)
	if err != nil {
		return nil, err
	}
	if err := s.requirePostPolicy(ctx, channel); err != nil {
		return nil, err
	}
	if isDM(channel) || chatv1.ChannelKind(channel.Kind) != chatv1.ChannelKind_CHANNEL_KIND_TEXT {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errEventChannel)
	}
	var roomID *string
	if draft.place.VoiceChannelID != "" {
		if err := s.eventRoom(ctx, channel, draft.place.VoiceChannelID); err != nil {
			return nil, err
		}
		roomID = &draft.place.VoiceChannelID
	}
	var row messageRow
	var marker channelRead
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		// The channel row before any other, but for a voice room with a
		// lower id (seq.go, lockEventChannels). It also makes the count
		// and the insert one step, so two requests cannot both find room
		// for the last event.
		if err := lockEventChannels(ctx, qtx, channel.ID, draft.place.VoiceChannelID); err != nil {
			return err
		}
		upcoming, err := qtx.CountUpcomingEventsInChannel(ctx, dbgen.CountUpcomingEventsInChannelParams{
			ChannelID: channel.ID, Now: now,
		})
		if err != nil {
			return fmt.Errorf("count upcoming events: %w", err)
		}
		if upcoming >= maxUpcomingEvents {
			return connect.NewError(connect.CodeResourceExhausted,
				fmt.Errorf("a channel can have at most %d upcoming events", maxUpcomingEvents))
		}
		if row, err = recordEvent(ctx, qtx, channel, userID, scheduledEvent{Title: draft.title}); err != nil {
			return err
		}
		err = qtx.CreateScheduledEvent(ctx, dbgen.CreateScheduledEventParams{
			MessageID: row.ID, ChannelID: channel.ID, Details: draft.details,
			StartsAt: draft.startsAt, EndsAt: draft.endsAt,
			VoiceChannelID: roomID, Address: draft.place.Address, Link: draft.place.Link,
			CredentialID: botCredentialID(ctx),
		})
		if db.HasConstraint(err, "scheduled_events_credential_fkey") {
			return errTokenRevoked()
		}
		// The voice room was deleted since eventRoom read it.
		if db.HasCode(err, db.ForeignKeyViolation) {
			return apierr.Field(connect.CodeNotFound, "place.voice_channel_id", errors.New("channel not found"))
		}
		if err != nil {
			return fmt.Errorf("create scheduled event: %w", err)
		}
		// Whoever plans an event is going, until they say otherwise.
		if _, err := qtx.SetEventResponse(ctx, dbgen.SetEventResponseParams{
			MessageID: row.ID, UserID: userID, Going: true,
		}); err != nil {
			return fmt.Errorf("mark the creator going: %w", err)
		}
		// The author has read their own card, and everything above it.
		marker, err = markChannelRead(ctx, qtx, userID, channel, row.ID)
		return err
	})
	if err != nil {
		return nil, err
	}

	// The event is saved: from here on nothing fails the request. A
	// failed reload answers with no message and sends no event.
	s.publishChannelRead(userID, channel, marker)
	message, err := s.loadMessage(ctx, row.ID, spaceOf(channel))
	if err != nil {
		slog.Default().Warn("event: could not reload its card", "message_id", row.ID, "err", err)
		return connect.NewResponse(&chatv1.CreateEventResponse{}), nil
	}
	s.publishTo(channel, participants, events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageCreated{MessageCreated: message},
	}))
	return connect.NewResponse(&chatv1.CreateEventResponse{Message: message}), nil
}
