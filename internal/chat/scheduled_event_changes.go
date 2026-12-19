package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// What an edit and a cancel share: the rows they hold, the line they
// post and who it tells (docs/architecture/messaging.md → Events).

// lockEventChannels takes the channel rows a write to an event holds, in
// id order (seq.go): the event's own channel, and its voice room when
// roomID names one. The room is held only against a delete, which is all
// the foreign key on the event would take; taking it here, in order,
// keeps the write from waiting on a room while it holds its channel,
// which a delete of that room would deadlock with (lockChannelForDelete).
// A room that is gone is not found.
func lockEventChannels(ctx context.Context, qtx *dbgen.Queries, channelID, roomID string) error {
	lockRoom := func() error {
		_, err := qtx.LockChannelKeyShare(ctx, roomID)
		if errors.Is(err, pgx.ErrNoRows) {
			return apierr.Field(connect.CodeNotFound, "place.voice_channel_id", errors.New("channel not found"))
		}
		if err != nil {
			return fmt.Errorf("lock voice room: %w", err)
		}
		return nil
	}
	if roomID != "" && roomID < channelID {
		if err := lockRoom(); err != nil {
			return err
		}
	}
	if _, err := qtx.LockChannel(ctx, channelID); errors.Is(err, pgx.ErrNoRows) {
		// Deleted since the caller's access check.
		return errChannelNotFound()
	} else if err != nil {
		return fmt.Errorf("lock channel: %w", err)
	}
	if roomID != "" && roomID > channelID {
		return lockRoom()
	}
	return nil
}

// eventRow is a card's scheduled_events row; a card that has none is
// refused as not an event.
func eventRow(ctx context.Context, queries *dbgen.Queries, cardID string) (dbgen.ScheduledEvent, error) {
	stored, err := queries.GetScheduledEvent(ctx, cardID)
	if errors.Is(err, pgx.ErrNoRows) {
		return dbgen.ScheduledEvent{}, connect.NewError(connect.CodeFailedPrecondition, errNotAnEvent)
	}
	if err != nil {
		return dbgen.ScheduledEvent{}, fmt.Errorf("read scheduled event: %w", err)
	}
	return stored, nil
}

// eventNotice is a change line as saved, the items that tell people
// about it, and where it left the actor's read marker ("" when it did
// not move it: the actor posted through a token).
type eventNotice struct {
	line   messageRow
	items  []dbgen.ActivityItem
	marker string
}

// postEventChange records a change line by actorID inside a transaction
// that holds the channel row, with everyone going but the actor as its
// mentions and an activity item for each, and moves the actor's read
// marker to it (a session's alone). The goers are read here, under the lock, from the people
// who may read the channel now; check leaves out deactivated accounts.
func postEventChange(ctx context.Context, qtx *dbgen.Queries, check *recipientCheck, channel dbgen.Channel, actorID string, change eventChanged) (eventNotice, error) {
	line, err := recordEvent(ctx, qtx, channel, actorID, change)
	if err != nil {
		return eventNotice{}, err
	}
	goers, err := qtx.ListEventGoers(ctx, dbgen.ListEventGoersParams{MessageID: change.EventID, ExceptUserID: &actorID})
	if err != nil {
		return eventNotice{}, fmt.Errorf("list who is going: %w", err)
	}
	if goers, err = check.active(ctx, goers); err != nil {
		return eventNotice{}, err
	}
	if len(goers) > 0 {
		if err := qtx.InsertMessageMentions(ctx, dbgen.InsertMessageMentionsParams{MessageID: line.ID, UserIds: goers}); err != nil {
			return eventNotice{}, fmt.Errorf("record mention: %w", err)
		}
	}
	// The actor has read their own line, and everything above it.
	marker, err := markChannelRead(ctx, qtx, actorID, channel.ID, line.ID)
	if err != nil {
		return eventNotice{}, err
	}
	items, err := recordMentions(ctx, qtx, check, line, channel, goers)
	if err != nil {
		return eventNotice{}, err
	}
	return eventNotice{line: line, items: items, marker: marker}, nil
}

// publishEventChange tells the channel about a saved edit or cancel: the
// card as message_updated at the seq the write gave it, then the change
// line when one was posted, with its activity items. Nothing here fails
// the request: the card comes back nil when it could not be reloaded.
func (s *Service) publishEventChange(ctx context.Context, channel dbgen.Channel, participants []string, cardID string, cardSeq int64, notice *eventNotice, actor *chatv1.MessageAuthor) *chatv1.Message {
	card, err := s.loadMessage(ctx, cardID, spaceOf(channel))
	if err != nil {
		slog.Default().Warn("event: could not reload its card", "message_id", cardID, "err", err)
		card = nil
	} else {
		// At the seq this write took, whatever the reload read
		// (SetPollVote).
		card.Seq = cardSeq
		s.publishTo(channel, participants, events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: card},
		}))
	}
	if notice == nil {
		return card
	}
	s.publishChannelRead(notice.line.AuthorID, channel, notice.marker)
	line, err := s.loadMessage(ctx, notice.line.ID, spaceOf(channel))
	if err != nil {
		slog.Default().Warn("event: could not reload its change line", "message_id", notice.line.ID, "err", err)
	} else {
		line.Seq = notice.line.Seq
		s.publishTo(channel, participants, events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_MessageCreated{MessageCreated: line},
		}))
	}
	s.publishActivity(notice.items, notice.line, actor, "")
	return card
}
