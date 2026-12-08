package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// Answering an event (docs/architecture/messaging.md → Events).

// SetEventResponse sets the caller's answer to an event that has not
// ended or been cancelled, or takes it back, where they may react: an
// announcement channel's members answer. An answer marks nothing unread,
// records no activity and leaves the channel's last message alone. One
// that changes nothing writes and publishes nothing.
func (s *Service) SetEventResponse(ctx context.Context, req *connect.Request[chatv1.SetEventResponseRequest]) (*connect.Response[chatv1.SetEventResponseResponse], error) {
	answer := req.Msg.Response
	if _, known := chatv1.EventResponse_name[int32(answer)]; !known {
		return nil, apierr.Field(connect.CodeInvalidArgument, "response", errors.New("answer Going or Can't go, or nothing"))
	}
	userID := authctx.UserID(ctx)
	msg, err := s.q.GetMessage(ctx, req.Msg.MessageId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "message")
	}
	channel, participants, err := s.writableChannel(ctx, msg.ChannelID)
	if err != nil {
		return nil, err
	}
	// After the access check, so only someone who may write here learns
	// what the row is.
	if err := eventCard(msg); err != nil {
		return nil, err
	}
	var seq int64
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		// The stamp's seq is the first write, so it takes the channel row
		// before any other (seq.go).
		var err error
		if seq, err = stampMessage(ctx, qtx, channel.ID, msg.ID); err != nil {
			return err
		}
		// A cancel or a delete may have committed since the check above.
		live, err := liveMessage(ctx, qtx, msg.ID)
		if err != nil {
			return err
		}
		if err := eventCard(live); err != nil {
			return err
		}
		stored, err := qtx.GetScheduledEvent(ctx, msg.ID)
		if errors.Is(err, pgx.ErrNoRows) {
			return connect.NewError(connect.CodeFailedPrecondition, errNotAnEvent)
		}
		if err != nil {
			return fmt.Errorf("read scheduled event: %w", err)
		}
		// The clock is read under the lock: the event may have ended while
		// this waited for the channel row.
		if err := openEvent(stored, time.Now()); err != nil {
			return err
		}
		var changed int64
		if answer == chatv1.EventResponse_EVENT_RESPONSE_UNSPECIFIED {
			changed, err = qtx.ClearEventResponse(ctx, dbgen.ClearEventResponseParams{MessageID: msg.ID, UserID: userID})
		} else {
			changed, err = qtx.SetEventResponse(ctx, dbgen.SetEventResponseParams{
				MessageID: msg.ID, UserID: userID, Going: answer == chatv1.EventResponse_EVENT_RESPONSE_GOING,
			})
		}
		if err != nil {
			return fmt.Errorf("set event response: %w", err)
		}
		if changed == 0 {
			return errUnchanged // rolls the stamp back: no seq with no event
		}
		return nil
	})
	unchanged := errors.Is(err, errUnchanged)
	if err != nil && !unchanged {
		return nil, err
	}

	// The answer is saved: a failed reload answers with no message and
	// sends no event, rather than reporting the save as failed.
	out, err := s.loadMessage(ctx, msg.ID, spaceOf(channel))
	if err != nil {
		slog.Default().Warn("event response: could not reload the card", "message_id", msg.ID, "err", err)
		return connect.NewResponse(&chatv1.SetEventResponseResponse{}), nil
	}
	if !unchanged {
		// At the seq this answer took, whatever the reload read, as a
		// poll's vote is published (SetPollVote).
		out.Seq = seq
		s.publishTo(channel, participants, events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: out},
		}))
	}
	return connect.NewResponse(&chatv1.SetEventResponseResponse{Message: out}), nil
}
