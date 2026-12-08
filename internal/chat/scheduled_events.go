package chat

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/pbtime"
)

// Events (docs/architecture/messaging.md → Events): an event is a system
// message of kind 10 by whoever planned it, drawn as a card, with its
// title in the row's content, everything else in scheduled_events and
// its answers in scheduled_event_responses. The line posted at its start
// is kind 11 and the line about a change or a cancel kind 12, each
// referring to the card. None is quiet. "Event" alone already means a
// system message's event here, so the code says scheduled event.

// defaultEventLength is how long an event with no end lasts.
const defaultEventLength = time.Hour

// eventPlace is where an event happens: at most one of a voice channel
// of the space, an in-person place and a web link.
type eventPlace struct {
	VoiceChannelID string `json:"voice_channel_id,omitempty"`
	Address        string `json:"address,omitempty"`
	Link           string `json:"link,omitempty"`
}

// proto is the place as a client reads it, nil when there is none.
func (place eventPlace) proto() *chatv1.EventPlace {
	switch {
	case place.VoiceChannelID != "":
		return &chatv1.EventPlace{Kind: &chatv1.EventPlace_VoiceChannelId{VoiceChannelId: place.VoiceChannelID}}
	case place.Address != "":
		return &chatv1.EventPlace{Kind: &chatv1.EventPlace_Address{Address: place.Address}}
	case place.Link != "":
		return &chatv1.EventPlace{Kind: &chatv1.EventPlace_Link{Link: place.Link}}
	}
	return nil
}

// placeOf is a stored event's place.
func placeOf(stored dbgen.ScheduledEvent) eventPlace {
	place := eventPlace{Address: stored.Address, Link: stored.Link}
	if stored.VoiceChannelID != nil {
		place.VoiceChannelID = *stored.VoiceChannelID
	}
	return place
}

// scheduledEvent is an event's card. Its data is empty: the title is the
// row's content and the rest is not in the row at all.
type scheduledEvent struct {
	bareEvent
	Title string `json:"-"`
	// stored and responses are read by addEventState; stored is nil on a
	// row that has no event left (a tombstone).
	stored    *dbgen.ScheduledEvent
	responses []dbgen.ScheduledEventResponse
}

func (scheduledEvent) kind() int16 { return kindScheduledEvent }
func (event scheduledEvent) check() error {
	if event.Title == "" {
		return errors.New("an event has a title")
	}
	return nil
}
func (event scheduledEvent) content() string { return event.Title }

// people: who cancelled it and everyone who answered.
func (event scheduledEvent) people() []string {
	var ids []string
	if event.stored != nil && event.stored.CancelledBy != nil {
		ids = append(ids, *event.stored.CancelledBy)
	}
	for _, response := range event.responses {
		ids = append(ids, response.UserID)
	}
	return ids
}

func (event scheduledEvent) proto(authors map[string]*chatv1.MessageAuthor) *chatv1.SystemEvent {
	card := &chatv1.ScheduledEvent{Title: event.Title}
	if stored := event.stored; stored != nil {
		card.Details = stored.Details
		card.StartsAt = pbtime.OrNil(&stored.StartsAt)
		card.EndsAt = pbtime.OrNil(stored.EndsAt)
		card.Place = placeOf(*stored).proto()
		card.CancelledAt = pbtime.OrNil(stored.CancelledAt)
		if stored.CancelledBy != nil {
			card.CancelledBy = authorOrUnknown(authors, *stored.CancelledBy)
		}
		card.Revision = stored.Revision
	}
	for _, response := range event.responses {
		if response.Going {
			card.Going = append(card.Going, authorOrUnknown(authors, response.UserID))
		} else {
			card.NotGoing = append(card.NotGoing, authorOrUnknown(authors, response.UserID))
		}
	}
	return &chatv1.SystemEvent{Kind: &chatv1.SystemEvent_ScheduledEvent{ScheduledEvent: card}}
}

// eventStarted is the line posted when an event's start comes, by its
// creator: a snapshot of the title, the place and the times, so it draws
// with no read of the card and a client can tell whether it is still
// happening. A line posted before the times were recorded has none.
// EventID is stored in the row's reference_message_id and not in its
// data.
type eventStarted struct {
	bareEvent
	EventID  string     `json:"-"`
	Title    string     `json:"title"`
	Place    eventPlace `json:"place"`
	StartsAt *time.Time `json:"starts_at,omitempty"`
	EndsAt   *time.Time `json:"ends_at,omitempty"`
}

func (eventStarted) kind() int16 { return kindEventStarted }
func (event eventStarted) check() error {
	if event.EventID == "" {
		return errors.New("a start line names its event")
	}
	return nil
}
func (eventStarted) checkAbout(about messageRow) error { return eventCard(about) }
func (event eventStarted) referenceID() string         { return event.EventID }
func (event eventStarted) content() string             { return event.Title }
func (event eventStarted) proto(map[string]*chatv1.MessageAuthor) *chatv1.SystemEvent {
	return &chatv1.SystemEvent{Kind: &chatv1.SystemEvent_EventStarted{
		EventStarted: &chatv1.EventStarted{
			Title: event.Title, Place: event.Place.proto(),
			StartsAt: pbtime.OrNil(event.StartsAt), EndsAt: pbtime.OrNil(event.EndsAt),
		},
	}}
}

// eventChanged is the line posted when an event is moved, its place
// changes or it is cancelled, by whoever did it: a snapshot of what
// changed. The times and the place are the new ones, each present only
// when its flag says it changed.
type eventChanged struct {
	bareEvent
	EventID      string     `json:"-"`
	Title        string     `json:"title"`
	Cancelled    bool       `json:"cancelled,omitempty"`
	TimeChanged  bool       `json:"time_changed,omitempty"`
	PlaceChanged bool       `json:"place_changed,omitempty"`
	StartsAt     *time.Time `json:"starts_at,omitempty"`
	EndsAt       *time.Time `json:"ends_at,omitempty"`
	Place        eventPlace `json:"place"`
}

func (eventChanged) kind() int16 { return kindEventChanged }
func (event eventChanged) check() error {
	if event.EventID == "" {
		return errors.New("a change line names its event")
	}
	return nil
}
func (eventChanged) checkAbout(about messageRow) error { return eventCard(about) }
func (event eventChanged) referenceID() string         { return event.EventID }
func (event eventChanged) content() string             { return event.Title }
func (event eventChanged) proto(map[string]*chatv1.MessageAuthor) *chatv1.SystemEvent {
	return &chatv1.SystemEvent{Kind: &chatv1.SystemEvent_EventChanged{EventChanged: &chatv1.EventChanged{
		Title: event.Title, Cancelled: event.Cancelled,
		TimeChanged: event.TimeChanged, PlaceChanged: event.PlaceChanged,
		StartsAt: pbtime.OrNil(event.StartsAt), EndsAt: pbtime.OrNil(event.EndsAt),
		Place: event.Place.proto(),
	}}}
}

// cancelsEvent says whether a change line's data records a cancel, for
// its preview. Data that is absent or does not read is a change.
func cancelsEvent(data []byte) bool {
	var change eventChanged
	return len(data) > 0 && json.Unmarshal(data, &change) == nil && change.Cancelled
}

var (
	errNotAnEvent     = errors.New("that message is not an event")
	errEventCancelled = errors.New("this event was cancelled")
	errEventOver      = errors.New("this event has ended")
)

// eventCard refuses a row that is not a live event's card, as
// FailedPrecondition: a message, another system row, a tombstone.
func eventCard(row messageRow) error {
	if row.Kind != kindScheduledEvent || row.DeletedAt != nil {
		return connect.NewError(connect.CodeFailedPrecondition, errNotAnEvent)
	}
	return nil
}

// eventEnd is when an event is over: its end, or an hour after its start
// when it has none. From its start until then it is happening.
func eventEnd(stored dbgen.ScheduledEvent) time.Time {
	if stored.EndsAt != nil {
		return *stored.EndsAt
	}
	return stored.StartsAt.Add(defaultEventLength)
}

// openEvent refuses an event that takes no more answers at now: one that
// was cancelled, or has ended.
func openEvent(stored dbgen.ScheduledEvent, now time.Time) error {
	switch {
	case stored.CancelledAt != nil:
		return connect.NewError(connect.CodeFailedPrecondition, errEventCancelled)
	case !now.Before(eventEnd(stored)):
		return connect.NewError(connect.CodeFailedPrecondition, errEventOver)
	}
	return nil
}

// addEventState gives each live card among a page's events its title,
// its scheduled_events row and its answers, in two queries, and none
// when the page holds no card.
func (s *Service) addEventState(ctx context.Context, rows []dbgen.MessageWithReply, rowEvents []systemEvent) error {
	var cardIDs []string
	for index, row := range rows {
		if _, isCard := rowEvents[index].(scheduledEvent); isCard && row.DeletedAt == nil {
			cardIDs = append(cardIDs, row.ID)
		}
	}
	if len(cardIDs) == 0 {
		return nil
	}
	stored, err := s.q.ListScheduledEventsForMessages(ctx, cardIDs)
	if err != nil {
		return fmt.Errorf("list scheduled events: %w", err)
	}
	byCard := map[string]*dbgen.ScheduledEvent{}
	for index := range stored {
		byCard[stored[index].MessageID] = &stored[index]
	}
	responses, err := s.q.ListEventResponsesForMessages(ctx, cardIDs)
	if err != nil {
		return fmt.Errorf("list event responses: %w", err)
	}
	responsesByCard := map[string][]dbgen.ScheduledEventResponse{}
	for _, response := range responses {
		responsesByCard[response.MessageID] = append(responsesByCard[response.MessageID], response)
	}
	for index, row := range rows {
		if card, isCard := rowEvents[index].(scheduledEvent); isCard && row.DeletedAt == nil {
			card.Title = row.Content
			card.stored = byCard[row.ID]
			card.responses = responsesByCard[row.ID]
			rowEvents[index] = card
		}
	}
	return nil
}

// eventReportText is a report's copy of a card: the title, and the
// details under it when there are any.
func eventReportText(title, details string) string {
	if details == "" {
		return title
	}
	return title + "\n\n" + details
}

// reportedText is what a report copies of a live message: its content,
// and for an event's card the details too. A card with no event row is
// copied by its title alone.
func reportedText(ctx context.Context, qtx *dbgen.Queries, live messageRow) (string, error) {
	if live.Kind != kindScheduledEvent {
		return live.Content, nil
	}
	stored, err := qtx.GetScheduledEvent(ctx, live.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return live.Content, nil
	}
	if err != nil {
		return "", fmt.Errorf("read scheduled event: %w", err)
	}
	return eventReportText(live.Content, stored.Details), nil
}
