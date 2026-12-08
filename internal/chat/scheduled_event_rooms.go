package chat

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"

	"github.com/jackc/pgx/v5"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// A voice room that events name is deleted
// (docs/architecture/messaging.md → Events): each event stays, with no
// place, and its card is stamped and sent again.

// roomDeleteAttempts is how often a delete of a voice room starts over
// because an event in a channel it had not locked came to name the room.
const roomDeleteAttempts = 3

// errRoomEventsMoved starts such a delete over.
var errRoomEventsMoved = errors.New("an event elsewhere now names the room")

// clearedCard is the card of an event that lost its voice room, and the
// position that stamped it.
type clearedCard struct {
	id        string
	channelID string
	seq       int64
}

// lockChannelForDelete is the first step of a channel delete's
// transaction: it holds the channel's row and, for a voice room, takes
// the room off the events that name it and stamps their cards.
//
// Stamping a card needs its channel's row, so the transaction holds the
// room and every channel in eventChannels, which the caller read just
// before; all are taken in id order (seq.go). A write to an event takes
// its channel and its room in the same order (lockEventChannels), so
// neither waits on a row while holding one the other wants.
//
// An event in a channel outside eventChannels can have come to name the
// room since they were read. With retry set that is errRoomEventsMoved,
// for the caller to read them again; without, it is left to the foreign
// key, which clears the room with no stamp.
func lockChannelForDelete(ctx context.Context, qtx *dbgen.Queries, channel dbgen.Channel, eventChannels []string, retry bool) ([]clearedCard, error) {
	ids := append([]string{channel.ID}, eventChannels...)
	slices.Sort(ids)
	for _, id := range slices.Compact(ids) {
		_, err := qtx.LockChannel(ctx, id)
		switch {
		case err == nil:
		case !errors.Is(err, pgx.ErrNoRows):
			return nil, fmt.Errorf("lock channel: %w", err)
		case id == channel.ID:
			return nil, apierr.NotFoundOr(err, "channel")
		}
		// An event's channel that is gone took its events with it.
	}
	if !isVoice(channel) {
		return nil, nil
	}
	rows, err := qtx.ClearEventRoom(ctx, dbgen.ClearEventRoomParams{VoiceChannelID: channel.ID, ChannelIds: eventChannels})
	if err != nil {
		return nil, fmt.Errorf("clear events' room: %w", err)
	}
	// The room is held, so no event can come to name it from here on.
	elsewhere, err := qtx.ListEventChannelsUsingRoom(ctx, channel.ID)
	if err != nil {
		return nil, fmt.Errorf("list events' channels: %w", err)
	}
	if len(elsewhere) > 0 && retry {
		return nil, errRoomEventsMoved
	}
	// Each channel's cards in the order they were posted.
	slices.SortFunc(rows, func(one, other dbgen.ClearEventRoomRow) int {
		return cmp.Or(cmp.Compare(one.ChannelID, other.ChannelID), cmp.Compare(one.MessageID, other.MessageID))
	})
	cleared := make([]clearedCard, 0, len(rows))
	for _, row := range rows {
		seq, err := stampMessage(ctx, qtx, row.ChannelID, row.MessageID)
		if err != nil {
			return nil, err
		}
		cleared = append(cleared, clearedCard{id: row.MessageID, channelID: row.ChannelID, seq: seq})
	}
	return cleared, nil
}

// publishClearedCards sends each card that lost its room to its own
// channel as message_updated, at the seq the delete gave it.
func (s *Service) publishClearedCards(ctx context.Context, spaceID string, cards []clearedCard) {
	channels := map[string]dbgen.Channel{}
	for _, card := range cards {
		channel, known := channels[card.channelID]
		if !known {
			var err error
			if channel, err = s.q.GetChannel(ctx, card.channelID); err != nil {
				slog.Default().Warn("event: could not read the channel of a card that lost its room", "message_id", card.id, "err", err)
				continue
			}
			channels[card.channelID] = channel
		}
		out, err := s.loadMessage(ctx, card.id, spaceID)
		if err != nil {
			slog.Default().Warn("event: could not reload a card that lost its room", "message_id", card.id, "err", err)
			continue
		}
		out.Seq = card.seq
		s.publishChannel(ctx, channel, events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: out},
		}))
	}
}
