package chat

import (
	"context"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db"
	"github.com/getstoop/stoop/internal/dbgen"
)

// Editing an event (docs/architecture/messaging.md → Events).

var (
	errNotEventCreator = errors.New("only the person who planned this event can change it")
	errEventStarted    = errors.New("an event's start can't change once it has started")
	errEventMoved      = errors.New("the event changed while this was being saved; try again")
)

// eventEdit is an event as an edit asks for it, and what of it differs
// from the event as stored.
type eventEdit struct {
	draft        eventDraft
	titleChanged bool
	otherChanged bool // the details, a time or the place
	timeChanged  bool
	placeChanged bool
}

// editedEvent is the edit a request asks of an event at now, or why it
// is refused. Every field is checked as CreateEvent checks it, with two
// allowances: a start that is not being moved may have passed, and an
// event whose voice room was deleted may go on having no place. A start
// cannot move once it has come or the start job has claimed the event,
// and an end that changes must leave the event not yet over: ending one
// early is a cancel. It reads nothing, so UpdateEvent runs it again on
// the row it holds.
func editedEvent(req *chatv1.UpdateEventRequest, title string, stored dbgen.ScheduledEvent, now time.Time) (eventEdit, error) {
	if err := openEvent(stored, now); err != nil {
		return eventEdit{}, err
	}
	var edit eventEdit
	var err error
	if edit.draft.title, err = eventTitle(req.Title); err != nil {
		return eventEdit{}, err
	}
	if edit.draft.details, err = eventDetails(req.Details); err != nil {
		return eventEdit{}, err
	}
	if req.StartsAt.CheckValid() != nil {
		// No start, or none that reads: eventTimes says which.
		_, _, err := eventTimes(req.StartsAt, nil, now)
		return eventEdit{}, err
	}
	keepsStart := wholeMinute(req.StartsAt.AsTime()).Equal(stored.StartsAt)
	judgedAt := now
	switch {
	case keepsStart:
		// A kept start is judged as it was while still ahead: it met the
		// rules for a start when it was set.
		judgedAt = stored.StartsAt.Add(-time.Minute)
	case stored.StartedAt != nil || !now.Before(stored.StartsAt):
		return eventEdit{}, apierr.Field(connect.CodeFailedPrecondition, "starts_at", errEventStarted)
	}
	if edit.draft.startsAt, edit.draft.endsAt, err = eventTimes(req.StartsAt, req.EndsAt, judgedAt); err != nil {
		return eventEdit{}, err
	}
	endChanged := !sameInstant(edit.draft.endsAt, stored.EndsAt)
	if endChanged && !now.Before(eventEnd(dbgen.ScheduledEvent{StartsAt: edit.draft.startsAt, EndsAt: edit.draft.endsAt})) {
		return eventEdit{}, eventField("ends_at", "an event's new end must be in the future")
	}
	was := placeOf(stored)
	if req.Place != nil || was != (eventPlace{}) {
		if edit.draft.place, err = requestedPlace(req.Place); err != nil {
			return eventEdit{}, err
		}
	}
	edit.titleChanged = edit.draft.title != title
	edit.timeChanged = !keepsStart || endChanged
	edit.placeChanged = edit.draft.place != was
	edit.otherChanged = edit.timeChanged || edit.placeChanged || edit.draft.details != stored.Details
	return edit, nil
}

// sameInstant says two optional times are both absent or the same moment.
func sameInstant(one, other *time.Time) bool {
	if one == nil || other == nil {
		return one == other
	}
	return one.Equal(*other)
}

// UpdateEvent changes an event's title, details, times and place for its
// creator, where they may still post, until it has ended or been
// cancelled. The request is the whole event as it should read; one that
// changes nothing writes and publishes nothing. A changed time or place
// posts one change line by the creator and alerts everyone else who is
// going; a changed title or details changes the card alone, and the card
// is not marked edited.
func (s *Service) UpdateEvent(ctx context.Context, req *connect.Request[chatv1.UpdateEventRequest]) (*connect.Response[chatv1.UpdateEventResponse], error) {
	userID := authctx.UserID(ctx)
	msg, err := s.q.GetMessage(ctx, req.Msg.MessageId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "message")
	}
	// Authorship is not access: a creator removed from the channel edits
	// nothing.
	channel, participants, err := s.writableChannel(ctx, msg.ChannelID)
	if err != nil {
		return nil, err
	}
	// An edit posts as a message's edit does: not in a channel that has
	// since become an announcement channel. A cancel is not held to this.
	if err := s.requirePostPolicy(ctx, channel); err != nil {
		return nil, err
	}
	if err := eventCard(msg); err != nil {
		return nil, err
	}
	if msg.AuthorID != userID {
		return nil, connect.NewError(connect.CodePermissionDenied, errNotEventCreator)
	}
	stored, err := eventRow(ctx, s.q, msg.ID)
	if err != nil {
		return nil, err
	}
	edit, err := editedEvent(req.Msg, msg.Content, stored, time.Now())
	if err != nil {
		return nil, err
	}
	// A room is checked when the edit chooses it, not while it is kept:
	// the check reads through the pool, so it runs before the transaction.
	checkedRoom := ""
	if room := edit.draft.place.VoiceChannelID; room != "" && edit.placeChanged {
		if err := s.eventRoom(ctx, channel, room); err != nil {
			return nil, err
		}
		checkedRoom = room
	}
	authors, err := s.resolveAuthors(ctx, []string{userID})
	if err != nil {
		return nil, err
	}
	var seq int64
	var notice *eventNotice
	// Who is going, resolved before the transaction (deactivated_recipients.go).
	known, err := s.eventRecipients(ctx, msg.ID, &userID)
	if err != nil {
		return nil, err
	}
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		// The channel rows first, in id order, then the stamp (seq.go).
		if err := lockEventChannels(ctx, qtx, channel.ID, edit.draft.place.VoiceChannelID); err != nil {
			return err
		}
		var err error
		if seq, err = stampMessage(ctx, qtx, channel.ID, msg.ID); err != nil {
			return err
		}
		// An edit, a cancel or a delete may have committed since the
		// checks above: the edit is judged again on the rows held.
		live, err := liveMessage(ctx, qtx, msg.ID)
		if err != nil {
			return err
		}
		if err := eventCard(live); err != nil {
			return err
		}
		held, err := eventRow(ctx, qtx, msg.ID)
		if err != nil {
			return err
		}
		// The clock is read with the channel held: the wait for it may
		// have been long, and the start job claims under the same lock.
		if edit, err = editedEvent(req.Msg, live.Content, held, time.Now()); err != nil {
			return err
		}
		if !edit.titleChanged && !edit.otherChanged {
			return errUnchanged // rolls the stamp back: no seq with no event
		}
		draft := edit.draft
		// The room became a new choice only under the lock, unchecked.
		if room := draft.place.VoiceChannelID; room != "" && edit.placeChanged && room != checkedRoom {
			return connect.NewError(connect.CodeAborted, errEventMoved)
		}
		if edit.titleChanged {
			if _, err := qtx.SetEventTitle(ctx, dbgen.SetEventTitleParams{ID: msg.ID, Title: draft.title}); err != nil {
				return fmt.Errorf("set event title: %w", err)
			}
		}
		var roomID *string
		if draft.place.VoiceChannelID != "" {
			roomID = &draft.place.VoiceChannelID
		}
		// Also when only the title changed: the edit is counted.
		if err := qtx.UpdateScheduledEvent(ctx, dbgen.UpdateScheduledEventParams{
			MessageID: msg.ID, Details: draft.details, StartsAt: draft.startsAt, EndsAt: draft.endsAt,
			VoiceChannelID: roomID, Address: draft.place.Address, Link: draft.place.Link,
			// A bot's start line answers to the token that changed it last.
			CredentialID: botCredentialID(ctx),
		}); db.HasConstraint(err, "scheduled_events_credential_fkey") {
			return errTokenRevoked()
		} else if err != nil {
			return fmt.Errorf("update scheduled event: %w", err)
		}
		if !edit.timeChanged && !edit.placeChanged {
			return nil
		}
		// One line for the edit, naming each of the two that changed.
		change := eventChanged{EventID: msg.ID, Title: draft.title, TimeChanged: edit.timeChanged, PlaceChanged: edit.placeChanged}
		if edit.timeChanged {
			change.StartsAt, change.EndsAt = &draft.startsAt, draft.endsAt
		}
		if edit.placeChanged {
			change.Place = draft.place
		}
		posted, err := postEventChange(ctx, qtx, known, channel, userID, change)
		notice = &posted
		return err
	})
	if errors.Is(err, errUnchanged) {
		// Nothing was written: the card as it stands, and no event.
		out, err := s.loadMessage(ctx, msg.ID, spaceOf(channel))
		if err != nil {
			return nil, err
		}
		return connect.NewResponse(&chatv1.UpdateEventResponse{Message: out}), nil
	}
	if err != nil {
		return nil, err
	}
	out := s.publishEventChange(ctx, channel, participants, msg.ID, seq, notice, authorOrUnknown(authors, userID))
	return connect.NewResponse(&chatv1.UpdateEventResponse{Message: out}), nil
}
