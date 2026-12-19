package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
)

// Reminders (docs/architecture/messaging.md → Reminders): a reminder
// waits in the reminders table, seen by nobody but the person who set
// it. At its time DeliverReminders posts it in its channel as a system
// message of kind 9 by that person, and the waiting row is gone.

const (
	// maxReminderLen counts the text as people read it, each mention
	// token as its @handle or #name. maxReminderStoredLen bounds the
	// text that waits, with its tokens written out as sent: 200 read
	// characters reach it only as about a hundred links to channels
	// with one-letter names. Neither bounds the delivered row: a kept
	// token takes its current handle or name, which may be longer than
	// the one it was sent with, as a message's does on an edit.
	maxReminderLen       = 200
	maxReminderStoredLen = maxMessageLen
	maxWaitingReminders  = 50
	// reminderBatch bounds one delivery run; what is left is due at the next.
	reminderBatch = 500

	// DeliverRemindersKind is the job kind internal/app registers for
	// DeliverReminders, and DeliverRemindersInterval how often it runs.
	DeliverRemindersKind     = "deliver_reminders"
	DeliverRemindersInterval = time.Minute
)

// reminderFired is a delivered reminder's row. Text is stored in the
// row's content and not in its data, which is {}: the text as its
// mentions were checked at delivery. EntireChannel and Here are the
// row's two mention flags, stored in its columns.
type reminderFired struct {
	bareEvent
	Text          string `json:"-"`
	EntireChannel bool   `json:"-"`
	Here          bool   `json:"-"`
}

func (reminderFired) kind() int16 { return kindReminder }
func (event reminderFired) check() error {
	if event.Text == "" {
		return errors.New("a reminder has text")
	}
	return nil
}
func (event reminderFired) content() string { return event.Text }
func (event reminderFired) everyone() (entireChannel, here bool) {
	return event.EntireChannel, event.Here
}
func (reminderFired) proto(map[string]*chatv1.MessageAuthor) *chatv1.SystemEvent {
	return &chatv1.SystemEvent{Kind: &chatv1.SystemEvent_Reminder{Reminder: &chatv1.Reminder{}}}
}

func errReminderNotFound() error {
	return connect.NewError(connect.CodeNotFound, errors.New("reminder not found"))
}

// reminderLine is a reminder's text as it waits: one line under
// pollLine's rules, its mention tokens kept as sent and each counted as
// the @handle or #name people read. Nothing in it is checked until it is
// delivered.
func reminderLine(value string) (string, error) {
	tooLong := connect.NewError(connect.CodeInvalidArgument,
		fmt.Errorf("a reminder can be at most %d characters", maxReminderLen))
	if utf8.RuneCountInString(strings.TrimSpace(value)) > maxReminderStoredLen {
		return "", tooLong
	}
	content, err := pollLine(value, "a reminder", maxReminderStoredLen)
	if err != nil {
		return "", err
	}
	if writtenLength(content) > maxReminderLen {
		return "", tooLong
	}
	return content, nil
}

// CreateReminder stores a reminder for a channel the caller may send a
// message in. The request says what time is meant and the server's clock
// decides the instant (reminder_time.go). Nothing is posted and nobody
// is told until then, and the text's mention tokens wait unchecked.
func (s *Service) CreateReminder(ctx context.Context, req *connect.Request[chatv1.CreateReminderRequest]) (*connect.Response[chatv1.CreateReminderResponse], error) {
	userID := authctx.UserID(ctx)
	content, err := reminderLine(req.Msg.Text)
	if err != nil {
		return nil, err
	}
	if content == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("a reminder needs some text"))
	}
	remindAt, err := reminderTime(req.Msg, time.Now())
	if err != nil {
		return nil, err
	}
	channel, _, err := s.writableChannel(ctx, req.Msg.ChannelId)
	if err != nil {
		return nil, err
	}
	if err := s.requirePostPolicy(ctx, channel); err != nil {
		return nil, err
	}
	// A person's reminder is delivered with no credential to ask, so what
	// this one covers is recorded now: a token without the grant sets a
	// reminder whose @channel and @here stay words, as in its own
	// message. The role is judged at delivery. A bot's records the token
	// that set it instead, and delivery asks that token everything.
	mayNotify := authctx.CoversSpace(ctx, authctx.MessagesNotifyEntireChannel, spaceOf(channel))
	credentialID := botCredentialID(ctx)
	var reminder dbgen.Reminder
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		// One count and insert per person at a time, or two requests
		// could both find room for the last one.
		if err := qtx.LockReminderOwner(ctx, userID); err != nil {
			return fmt.Errorf("lock reminder owner: %w", err)
		}
		waiting, err := qtx.CountRemindersByUser(ctx, userID)
		if err != nil {
			return fmt.Errorf("count reminders: %w", err)
		}
		if waiting >= maxWaitingReminders {
			return connect.NewError(connect.CodeResourceExhausted,
				fmt.Errorf("you can have at most %d reminders waiting", maxWaitingReminders))
		}
		reminder, err = qtx.CreateReminder(ctx, dbgen.CreateReminderParams{
			ID: rowid.New(), ChannelID: channel.ID, UserID: userID, Content: content, RemindAt: remindAt,
			MayNotifyEntireChannel: mayNotify, CredentialID: credentialID,
		})
		// The token that made the request was revoked since it was
		// checked, or else the channel was deleted.
		if db.HasConstraint(err, "reminders_credential_fkey") {
			return errTokenRevoked()
		}
		if db.HasCode(err, db.ForeignKeyViolation) {
			return errChannelNotFound()
		}
		if err != nil {
			return fmt.Errorf("create reminder: %w", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.CreateReminderResponse{
		Id: reminder.ID, RemindAt: timestamppb.New(reminder.RemindAt),
	}), nil
}

// DeleteReminder takes back a waiting reminder of the caller's own.
// Someone else's, one already posted and an id that names none are all
// not found, and so is one in a channel the caller's credential does not
// reach. It asks nothing else: a person who has left the channel still
// takes theirs back.
func (s *Service) DeleteReminder(ctx context.Context, req *connect.Request[chatv1.DeleteReminderRequest]) (*connect.Response[chatv1.DeleteReminderResponse], error) {
	if uuid.Validate(req.Msg.Id) != nil {
		return nil, errReminderNotFound()
	}
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		channelID, err := qtx.DeleteOwnReminder(ctx, dbgen.DeleteOwnReminderParams{ID: req.Msg.Id, UserID: authctx.UserID(ctx)})
		if errors.Is(err, pgx.ErrNoRows) {
			return errReminderNotFound()
		}
		if err != nil {
			return fmt.Errorf("delete reminder: %w", err)
		}
		if id, _ := authctx.From(ctx); !id.Credential.Kind.Bounded() {
			return nil
		}
		channel, err := qtx.GetChannel(ctx, channelID)
		if err != nil {
			return fmt.Errorf("look up channel: %w", err)
		}
		if requireChannelAction(ctx, channel, authctx.MessagesPost, authctx.DMsPost) != nil {
			return errReminderNotFound()
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.DeleteReminderResponse{}), nil
}

// ReminderReport is what one delivery run did with the reminders that
// were due.
type ReminderReport struct {
	// Delivered were posted in their channels.
	Delivered int64
	// Dropped were deleted unposted: the person may no longer post there.
	Dropped int64
	// Failed stay in the table for the next run.
	Failed int64
}

// DeliverReminders posts the reminders due at now, oldest first and at
// most reminderBatch of them, each in its own transaction. One that
// fails is logged and left for the next run, and the rest go on; the
// error says how many did.
func (s *Service) DeliverReminders(ctx context.Context, now time.Time) (ReminderReport, error) {
	var report ReminderReport
	due, err := s.q.ListDueReminders(ctx, dbgen.ListDueRemindersParams{Now: now, Limit: reminderBatch})
	if err != nil {
		return report, fmt.Errorf("list due reminders: %w", err)
	}
	for _, reminder := range due {
		if err := ctx.Err(); err != nil {
			return report, err
		}
		outcome, err := s.deliverReminder(ctx, reminder, now)
		switch {
		case err != nil:
			report.Failed++
			slog.Default().Warn("reminder: could not deliver it", "reminder_id", reminder.ID, "channel_id", reminder.ChannelID, "err", err)
		case outcome == reminderDelivered:
			report.Delivered++
		case outcome == reminderDropped:
			report.Dropped++
		}
	}
	if report.Failed > 0 {
		return report, fmt.Errorf("%d of %d due reminders could not be delivered and stay for the next run", report.Failed, len(due))
	}
	return report, nil
}

type reminderOutcome int

const (
	// reminderGone: an Undo, another dispatcher or a channel delete took
	// it first.
	reminderGone reminderOutcome = iota
	reminderDelivered
	reminderDropped
)

// deliverReminder posts one due reminder, or drops it when the person
// who set it may no longer post in its channel. The access checks run
// first, outside the transaction, as a request's do: they read through
// the pool and the ports, which a transaction holding the channel row
// must not wait on. The text's mentions are checked there too, as a
// sent message's are and under the same identity: who can read the
// channel now, and whether the person may address all of it. The
// transaction then takes the channel row before the reminder (seq.go):
// a channel delete holds the channel and cascades into reminders, so
// the other order would deadlock with it. A bot's is only prepared
// before the transaction, and decided in it, under the lock, once, on
// everything as it reads then (botMayPostNow): refused, it is dropped;
// allowed, it is posted. An error that may pass leaves the reminder for
// the next run.
func (s *Service) deliverReminder(ctx context.Context, due dbgen.ListDueRemindersRow, now time.Time) (reminderOutcome, error) {
	var channel dbgen.Channel
	var readers []string
	var poster context.Context
	var author *chatv1.MessageAuthor
	var refusal error
	// A bot's is prepared here and decided under the lock alone
	// (botMayPostNow); a person's is decided here, as a send is.
	bot := due.CredentialID != nil
	if bot {
		var err error
		if poster, author, err = s.botPoster(ctx, due.UserID, *due.CredentialID); err != nil {
			return reminderGone, err
		}
		if channel, err = s.q.GetChannel(ctx, due.ChannelID); errors.Is(err, pgx.ErrNoRows) {
			return reminderGone, nil // its delete took the reminder with it
		} else if err != nil {
			return reminderGone, fmt.Errorf("read channel: %w", err)
		}
		if readers, err = s.people(ctx, channel); err != nil {
			return reminderGone, fmt.Errorf("list participants: %w", err)
		}
	} else {
		poster, author, refusal = s.scheduledPoster(ctx, due.UserID)
		if refusal == nil {
			channel, readers, refusal = s.writableChannel(poster, due.ChannelID)
		}
		if refusal == nil {
			refusal = s.requirePostPolicy(poster, channel)
		}
		if refusal != nil && !dropsReminder(refusal) {
			return reminderGone, refusal
		}
	}
	var text string
	var mentions mentionResult
	if refusal == nil {
		checked, targets, err := s.checkMentions(poster, channel, readers, due.Content)
		if err != nil {
			return reminderGone, err
		}
		// targets is read from the text as it will be stored, after
		// every token was rewritten. A person's reminder set with a
		// credential that did not cover @channel and @here addresses
		// nobody through them, whatever that text has come to read: the
		// words stay words, and the people and groups it names are still
		// reached. A bot's is decided by its token, now, in
		// resolveMentions.
		if due.CredentialID == nil && !due.MayNotifyEntireChannel {
			targets.entireChannel, targets.here = false, false
		}
		// No author is left out: the person who set it is reached by
		// their own name, @channel and @here as anyone is.
		if mentions, err = s.resolveMentions(poster, channel, "", targets); err != nil {
			return reminderGone, err
		}
		text = checked
	}
	// One directory call for the people it may tell; a deactivated
	// account among them is told nothing (deactivated_recipients.go).
	known := mentions.userIDs
	if isDM(channel) {
		known = append(append([]string{}, known...), readers...)
	}
	users, err := s.usersByID(ctx, known)
	if err != nil {
		return reminderGone, fmt.Errorf("look up recipients: %w", err)
	}
	check := s.newRecipientCheck(users)
	if mentions.userIDs, err = check.active(ctx, mentions.userIDs); err != nil {
		return reminderGone, err
	}

	outcome := reminderGone
	var participants []string
	var row messageRow
	var items []dbgen.ActivityItem
	err = s.inTxWith(ctx, func(tx pgx.Tx, qtx *dbgen.Queries) error {
		if _, err := qtx.LockChannel(ctx, due.ChannelID); errors.Is(err, pgx.ErrNoRows) {
			return nil
		} else if err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
		reminder, err := qtx.ClaimReminder(ctx, dbgen.ClaimReminderParams{ID: due.ID, Now: now})
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("claim reminder: %w", err)
		}
		// A bot's is decided here, once, on everything as it reads now.
		if bot {
			var decided dbgen.Channel
			decided, err = s.botMayPostNow(ctx, tx, qtx, due.UserID, due.ChannelID, reminder.CredentialID)
			if refusal, err = refusedOrErr(err); err != nil {
				return err
			}
			if refusal == nil {
				channel = decided
			}
		}
		outcome = reminderDropped
		if refusal != nil {
			return nil
		}
		// Under the lock, what one statement can ask again of a person:
		// a removal from the channel that landed since the checks above.
		// A bot's place was asked just now, by botMayPostNow.
		if !bot {
			member, err := qtx.IsChannelMember(ctx, dbgen.IsChannelMemberParams{ChannelID: channel.ID, UserID: reminder.UserID})
			if err != nil {
				return fmt.Errorf("check membership: %w", err)
			}
			if !member {
				refusal = errors.New("no longer in the channel")
				return nil
			}
		}
		if participants, err = peopleWith(ctx, qtx, channel); err != nil {
			return fmt.Errorf("list participants: %w", err)
		}
		fired := reminderFired{Text: text, EntireChannel: mentions.entireChannel, Here: mentions.here}
		if row, err = recordEvent(ctx, qtx, channel, reminder.UserID, fired); err != nil {
			return err
		}
		if len(mentions.userIDs) > 0 {
			if err := qtx.InsertMessageMentions(ctx, dbgen.InsertMessageMentionsParams{MessageID: row.ID, UserIds: mentions.userIDs}); err != nil {
				return fmt.Errorf("record mention: %w", err)
			}
		}
		if items, err = recordReminderActivity(ctx, qtx, check, row, channel, participants, mentions.userIDs); err != nil {
			return err
		}
		outcome = reminderDelivered
		return nil
	})
	if err != nil {
		return reminderGone, err
	}
	if outcome == reminderDropped {
		slog.Default().Info("reminder: dropped, the person may no longer post there",
			"reminder_id", due.ID, "channel_id", due.ChannelID, "user_id", due.UserID, "reason", refusal)
	}
	if outcome != reminderDelivered {
		return outcome, nil
	}

	// The row is saved: from here on nothing fails the delivery. Nobody's
	// read marker moves, the person's own included: they are not at the
	// keyboard.
	if isDM(channel) {
		s.reopenDM(ctx, channel)
	}
	message, err := s.loadMessage(ctx, row.ID, spaceOf(channel))
	if err != nil {
		slog.Default().Warn("reminder: could not reload its row", "message_id", row.ID, "err", err)
	} else {
		s.publishTo(channel, participants, events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_MessageCreated{MessageCreated: message},
		}))
	}
	// The row's tokens carry the current names: they were checked a
	// moment ago.
	s.publishActivity(items, row, author, "")
	return reminderDelivered, nil
}

// recordReminderActivity is recordActivity for a delivered reminder. The
// people it mentions are alerted as a message's are, the person who set
// it among them when it names them. Beyond those, in a channel it only
// marks unread, as a poll does. In a conversation it alerts everyone in
// it, the person who set it included: it is the one message of theirs
// they were not there to send, and in their own notes they are the only
// one to tell. Someone mentioned there has their one alert already.
func recordReminderActivity(ctx context.Context, qtx *dbgen.Queries, check *recipientCheck, row messageRow, channel dbgen.Channel, participants, mentioned []string) ([]dbgen.ActivityItem, error) {
	items, err := recordMentions(ctx, qtx, check, row, channel, mentioned)
	if err != nil || !isDM(channel) {
		return items, err
	}
	told := make(map[string]bool, len(mentioned))
	for _, id := range mentioned {
		told[id] = true
	}
	inConversation, err := recordDM(ctx, qtx, check, row, channel, participants, told)
	return append(items, inConversation...), err
}

// dropsReminder says a refusal is the person's standing and not a
// passing failure: the channel is not theirs to read (or is hidden),
// they may not post in it, or a block or their account stands in the
// way. Anything else may pass, so the reminder is kept.
func dropsReminder(err error) bool {
	if err == nil {
		return false
	}
	var refusal *connect.Error
	if !errors.As(err, &refusal) {
		return false
	}
	switch refusal.Code() {
	case connect.CodeNotFound, connect.CodePermissionDenied, connect.CodeFailedPrecondition:
		return true
	}
	return false
}
