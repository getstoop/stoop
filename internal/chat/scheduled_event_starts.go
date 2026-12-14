package chat

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// An event's start (docs/architecture/messaging.md → Events): when it
// comes DeliverEventStarts posts a line of kind 11 in the event's
// channel, by its creator, and tells everyone who is going as a mention
// tells them.

const (
	// eventStartBatch bounds one run; what is left is due at the next.
	eventStartBatch = 500

	// DeliverEventStartsKind is the job kind internal/app registers for
	// DeliverEventStarts, and DeliverEventStartsInterval how often it runs.
	DeliverEventStartsKind     = "deliver_event_starts"
	DeliverEventStartsInterval = 30 * time.Second
)

// EventStartReport is what one run did with the events that were due.
type EventStartReport struct {
	// Delivered had their start line posted.
	Delivered int64
	// Skipped were marked done with nothing posted: the event was already
	// over when the run reached it, or it is a bot's that may no longer
	// post there.
	Skipped int64
	// Failed stay due for the next run.
	Failed int64
}

// DeliverEventStarts posts the start line of each event due at now,
// earliest first and at most eventStartBatch of them, each in its own
// transaction. One that fails is logged and left for the next run, and
// the rest go on; the error says how many did.
func (s *Service) DeliverEventStarts(ctx context.Context, now time.Time) (EventStartReport, error) {
	var report EventStartReport
	due, err := s.q.ListDueEventStarts(ctx, dbgen.ListDueEventStartsParams{Now: now, Lim: eventStartBatch})
	if err != nil {
		return report, fmt.Errorf("list due event starts: %w", err)
	}
	for _, event := range due {
		if err := ctx.Err(); err != nil {
			return report, err
		}
		outcome, err := s.deliverEventStart(ctx, event, now)
		switch {
		case err != nil:
			report.Failed++
			slog.Default().Warn("event start: could not deliver it", "message_id", event.MessageID, "channel_id", event.ChannelID, "err", err)
		case outcome == eventStartDelivered:
			report.Delivered++
		case outcome == eventStartSkipped:
			report.Skipped++
		}
	}
	if report.Failed > 0 {
		return report, fmt.Errorf("%d of %d due event starts could not be delivered and stay for the next run", report.Failed, len(due))
	}
	return report, nil
}

type eventStartOutcome int

const (
	// eventStartGone: another run, a cancel, a move or a delete of the
	// card or its channel took it first.
	eventStartGone eventStartOutcome = iota
	eventStartDelivered
	eventStartSkipped
)

// deliverEventStart posts one due event's start line. The transaction
// takes the channel row before the event (seq.go): a channel delete
// holds the channel and cascades into scheduled_events, so the other
// order would deadlock with it. The claim is started_at, so an event is
// handled once whatever follows. One whose live window has already
// passed at now is claimed and gets no line. Nothing asks what a person
// who created it may do: the line is theirs even if they have left the
// space. A bot's line is asked first, outside the transaction as a
// request's checks are, of the token the event recorded
// (botMayPostLater); refused, the event is claimed with no line and
// nobody is told. Under the lock the run asks again what may have moved
// since: the token the event records, the channel's post policy and the
// bot's place in the channel. Anything different rolls the claim back
// and the next run judges the event afresh. An error leaves the event
// for the next run.
func (s *Service) deliverEventStart(ctx context.Context, due dbgen.ListDueEventStartsRow, now time.Time) (eventStartOutcome, error) {
	bot := authctx.IdentityKind(due.AuthorKind) == authctx.KindBot
	var refusal error
	checkedPolicy := ""
	if bot {
		checkedPolicy, refusal = s.botMayPostLater(ctx, due.AuthorID, due.CredentialID, due.ChannelID)
		if refusal != nil && !dropsReminder(refusal) {
			return eventStartGone, refusal
		}
	}
	outcome := eventStartGone
	var channel dbgen.Channel
	var participants, goers []string
	var row messageRow
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if _, err := qtx.LockChannel(ctx, due.ChannelID); errors.Is(err, pgx.ErrNoRows) {
			return nil
		} else if err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
		stored, err := qtx.ClaimEventStart(ctx, dbgen.ClaimEventStartParams{MessageID: due.MessageID, Now: now})
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("claim event start: %w", err)
		}
		if bot {
			if moved, err := botEventMoved(ctx, qtx, due, stored, checkedPolicy, refusal); err != nil || moved {
				return cmp.Or(err, errEventRecheck)
			}
		}
		outcome = eventStartSkipped
		if refusal != nil || !now.Before(eventEnd(stored)) {
			return nil
		}
		// A deleted card has no event row; this is for one that slipped
		// past that, which a line could not refer to.
		card, err := qtx.GetMessage(ctx, due.MessageID)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read the card: %w", err)
		}
		if card.DeletedAt != nil {
			return nil
		}
		if channel, err = qtx.GetChannel(ctx, due.ChannelID); err != nil {
			return fmt.Errorf("read channel: %w", err)
		}
		if participants, err = peopleWith(ctx, qtx, channel); err != nil {
			return fmt.Errorf("list participants: %w", err)
		}
		// The lock holds a private channel's membership still. Leaving a
		// space takes no public channel's row, so someone going can leave
		// one after this read and still be named on the line; notify asks
		// again who can read the channel, so they get no item or push.
		if goers, err = qtx.ListEventGoers(ctx, dbgen.ListEventGoersParams{MessageID: due.MessageID}); err != nil {
			return fmt.Errorf("list people going: %w", err)
		}
		// The times as they stand, so a client can tell whether the event
		// is still happening without the card.
		startsAt := stored.StartsAt.UTC()
		started := eventStarted{EventID: card.ID, Title: card.Content, Place: placeOf(stored), StartsAt: &startsAt}
		if stored.EndsAt != nil {
			endsAt := stored.EndsAt.UTC()
			started.EndsAt = &endsAt
		}
		if row, err = recordEvent(ctx, qtx, channel, card.AuthorID, started); err != nil {
			return err
		}
		if len(goers) > 0 {
			if err := qtx.InsertMessageMentions(ctx, dbgen.InsertMessageMentionsParams{MessageID: row.ID, UserIds: goers}); err != nil {
				return fmt.Errorf("record people going: %w", err)
			}
		}
		outcome = eventStartDelivered
		return nil
	})
	if errors.Is(err, errEventRecheck) {
		return eventStartGone, nil
	}
	if err != nil {
		return eventStartGone, err
	}
	if outcome == eventStartSkipped && refusal != nil {
		slog.Default().Info("event start: no line, the bot may no longer post there",
			"message_id", due.MessageID, "channel_id", due.ChannelID, "user_id", due.AuthorID, "reason", refusal)
	}
	if outcome != eventStartDelivered {
		return outcome, nil
	}

	// The row is saved: from here on nothing fails the delivery. Nobody's
	// read marker moves, the creator's included: they are not at the
	// keyboard.
	message, err := s.loadMessage(ctx, row.ID, spaceOf(channel))
	if err != nil {
		slog.Default().Warn("event start: could not reload its row", "message_id", row.ID, "err", err)
	} else {
		s.publishTo(channel, participants, events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_MessageCreated{MessageCreated: message},
		}))
	}
	// Everyone going is alerted as a mention alerts them, the creator
	// among them. notify leaves out whoever blocked the creator.
	authors, err := s.resolveAuthors(ctx, []string{row.AuthorID})
	if err != nil {
		slog.Default().Warn("event start: could not look up the creator", "message_id", row.ID, "err", err)
	}
	about := alert{msg: row, spaceID: channel.SpaceID, author: authors[row.AuthorID]}
	if err := s.recordMentions(ctx, about, goers); err != nil {
		slog.Default().Warn("event start: could not alert the people going", "message_id", row.ID, "err", err)
	}
	return eventStartDelivered, nil
}

// errEventRecheck rolls back a bot's claim whose check no longer holds,
// so the next run judges the event again.
var errEventRecheck = errors.New("the bot's event changed since it was checked")

// botEventMoved reports whether what a bot's event was judged on has
// changed by the time its channel is locked: the token it records (an
// edit records the editor's, a revoke clears it), the channel's post
// policy, or, for a line the check allowed, the bot's place in the
// channel. A refusal that named no channel is not compared with one.
func botEventMoved(ctx context.Context, qtx *dbgen.Queries, due dbgen.ListDueEventStartsRow, stored dbgen.ScheduledEvent,
	checkedPolicy string, refusal error,
) (bool, error) {
	if !sameCredential(stored.CredentialID, due.CredentialID) {
		return true, nil
	}
	if checkedPolicy == "" {
		return false, nil
	}
	channel, err := qtx.GetChannel(ctx, due.ChannelID)
	if err != nil {
		return false, fmt.Errorf("read channel: %w", err)
	}
	if channel.PostPolicy != checkedPolicy {
		return true, nil
	}
	if refusal != nil {
		return false, nil
	}
	member, err := qtx.IsChannelMember(ctx, dbgen.IsChannelMemberParams{ChannelID: due.ChannelID, UserID: due.AuthorID})
	if err != nil {
		return false, fmt.Errorf("check membership: %w", err)
	}
	return !member, nil
}

func sameCredential(held, read *string) bool {
	if held == nil || read == nil {
		return held == read
	}
	return *held == *read
}
