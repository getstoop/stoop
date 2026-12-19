package chat

import (
	"context"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// Cancelling an event, and when its card may be deleted
// (docs/architecture/messaging.md → Events).

var errCancelFirst = errors.New("cancel this event before deleting it")

// CancelEvent cancels an event that has not ended: its creator may, or
// someone with messages.moderate, and either only where they may still
// write. The card stays, with cancelled_at and cancelled_by, and a
// change line by the canceller says so and alerts everyone else who is
// going.
func (s *Service) CancelEvent(ctx context.Context, req *connect.Request[chatv1.CancelEventRequest]) (*connect.Response[chatv1.CancelEventResponse], error) {
	userID := authctx.UserID(ctx)
	msg, err := s.q.GetMessage(ctx, req.Msg.MessageId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "message")
	}
	channel, participants, err := s.writableChannel(ctx, msg.ChannelID)
	if err != nil {
		return nil, err
	}
	// The cancel line is a row in the channel; a person may cancel their
	// own in an announcement channel, a bot only with the grant.
	if err := s.requireBotPostPolicy(ctx, channel); err != nil {
		return nil, err
	}
	if err := eventCard(msg); err != nil {
		return nil, err
	}
	if msg.AuthorID != userID {
		if err := s.requireOnMessageIn(ctx, channel, authctx.MessagesModerate); err != nil {
			return nil, err
		}
	}
	authors, err := s.resolveAuthors(ctx, []string{userID})
	if err != nil {
		return nil, err
	}
	// Who is going, resolved before the transaction (deactivated_recipients.go).
	known, err := s.eventRecipients(ctx, msg.ID, &userID)
	if err != nil {
		return nil, err
	}
	var seq int64
	var notice eventNotice
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		// The channel row before any other (seq.go).
		if _, err := qtx.LockChannel(ctx, channel.ID); err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
		if err := requireBotPostPolicyHeld(ctx, qtx, channel.ID); err != nil {
			return err
		}
		// Under the lock no edit, cancel or delete can land.
		live, err := liveMessage(ctx, qtx, msg.ID)
		if err != nil {
			return err
		}
		if err := eventCard(live); err != nil {
			return err
		}
		stored, err := eventRow(ctx, qtx, msg.ID)
		if err != nil {
			return err
		}
		// The clock is read with the channel held.
		now := time.Now()
		if err := openEvent(stored, now); err != nil {
			return err
		}
		cancelledAt := now.UTC()
		cancelled, err := qtx.CancelScheduledEvent(ctx, dbgen.CancelScheduledEventParams{
			MessageID: msg.ID, CancelledAt: &cancelledAt, CancelledBy: userID,
		})
		if err != nil {
			return fmt.Errorf("cancel scheduled event: %w", err)
		}
		if cancelled == 0 {
			return connect.NewError(connect.CodeFailedPrecondition, errEventCancelled)
		}
		// The card is stamped first and its line next, so their events go
		// out in that order.
		if seq, err = stampMessage(ctx, qtx, channel.ID, msg.ID); err != nil {
			return err
		}
		notice, err = postEventChange(ctx, qtx, known, channel, userID, eventChanged{EventID: msg.ID, Title: live.Content, Cancelled: true})
		return err
	})
	if err != nil {
		return nil, err
	}
	out := s.publishEventChange(ctx, channel, participants, msg.ID, seq, &notice, authorOrUnknown(authors, userID))
	return connect.NewResponse(&chatv1.CancelEventResponse{Message: out}), nil
}

// eventCardDeletable refuses its creator deleting the card of an event
// that is upcoming or happening: they cancel it instead, which tells the
// people going. Once it is cancelled or over the card deletes like any
// message. A creator who also holds messages.moderate is not refused,
// as no moderator is.
func (s *Service) eventCardDeletable(ctx context.Context, card messageRow, channel dbgen.Channel) error {
	if card.Kind != kindScheduledEvent || card.DeletedAt != nil {
		return nil
	}
	stored, err := s.q.GetScheduledEvent(ctx, card.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		// A card with no event left has nothing to cancel.
		return nil
	}
	if err != nil {
		return fmt.Errorf("read scheduled event: %w", err)
	}
	if openEvent(stored, time.Now()) != nil {
		return nil
	}
	err = s.requireOnMessageIn(ctx, channel, authctx.MessagesModerate)
	if code := connect.CodeOf(err); err != nil && (code == connect.CodePermissionDenied || code == connect.CodeNotFound) {
		return connect.NewError(connect.CodeFailedPrecondition, errCancelFirst)
	}
	return err
}
