package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// Deleting a message leaves a tombstone: the row stays with deleted_at
// set, no text and nothing hanging off it, stamped with the channel's
// next seq so the channel log carries the delete. Only the retention
// sweep hard-deletes rows (retention_sweep.go). A tombstone is shown to
// nobody, except a root whose thread still has live replies, which the
// channel shows as a placeholder. docs/architecture/messaging.md → Threads.

// liveMessage reads a write's target again inside the transaction, once
// the channel row is held: the handler checked it before the transaction
// began, and a delete can commit in between, which no foreign key stops
// now that a delete is a tombstone. It answers as the handler's own check
// does: a hidden tombstone is NotFound, a placeholder is refused. Either
// rolls the transaction back, so a position taken is not spent.
func liveMessage(ctx context.Context, qtx *dbgen.Queries, messageID string) (messageRow, error) {
	row, err := qtx.GetMessage(ctx, messageID)
	if errors.Is(err, pgx.ErrNoRows) {
		return messageRow{}, connect.NewError(connect.CodeNotFound, errMessageGone)
	}
	if err != nil {
		return messageRow{}, fmt.Errorf("read message: %w", err)
	}
	if row.DeletedAt != nil {
		return messageRow{}, placeholderError()
	}
	return row, nil
}

// tombstoneRow is the one delete path for a message row, inside a
// transaction that already holds the channel row: it blanks the row,
// drops what a hard delete used to cascade, and stamps it. A row that is
// a tombstone already is NotFound, so the position taken is not spent.
func tombstoneRow(ctx context.Context, qtx *dbgen.Queries, channelID, messageID string) (int64, error) {
	changed, err := qtx.TombstoneMessage(ctx, messageID)
	if err != nil {
		return 0, fmt.Errorf("tombstone message: %w", err)
	}
	if changed == 0 {
		return 0, connect.NewError(connect.CodeNotFound, errMessageGone)
	}
	return stampMessage(ctx, qtx, channelID, messageID)
}

// removedRow is a row a delete took with it, and the position that
// stamped it.
type removedRow struct {
	id  string
	seq int64
}

// kindsGoneWithMessage are the kinds of row that go when the message
// they are about is deleted: its pin rows, for a poll its closing row,
// and for an event's card its start line and change lines.
var kindsGoneWithMessage = []int16{kindMessagePinned, kindPollClosed, kindEventStarted, kindEventChanged}

// removeRowsAbout tombstones the rows about a message being deleted (its
// pin rows, a poll's closing row), oldest first, as a moderator's delete
// of a system row does, under the channel lock the caller holds. A
// closing row is not quiet, so the caller reads the channel's newest
// message again afterwards (hideRoot); a message kept as a placeholder
// has only pin rows, which are quiet.
func removeRowsAbout(ctx context.Context, qtx *dbgen.Queries, channelID, messageID string) ([]removedRow, error) {
	ids, err := qtx.ListLiveRowsAbout(ctx, dbgen.ListLiveRowsAboutParams{MessageID: messageID, Kinds: kindsGoneWithMessage})
	if err != nil {
		return nil, fmt.Errorf("list rows about a message: %w", err)
	}
	removed := make([]removedRow, 0, len(ids))
	for _, id := range ids {
		seq, err := tombstoneRow(ctx, qtx, channelID, id)
		if err != nil {
			return nil, err
		}
		removed = append(removed, removedRow{id: id, seq: seq})
	}
	return removed, nil
}

// publishRemoved tells the channel the rows a delete took with it went,
// after whatever the delete itself published, since their seqs follow.
func (s *Service) publishRemoved(ctx context.Context, channel dbgen.Channel, rows []removedRow) {
	for _, row := range rows {
		s.publishChannel(ctx, channel, messageDeleted(row.id, channel, "", row.seq))
	}
}

// tombstoned is what deleting one message did, for the events that follow
// the commit: its position, whether a root is kept as a placeholder (its
// thread has live replies), what a reply's delete did to its thread, the
// rows about a top-level message that went with it, and what it did to an
// open report of it.
type tombstoned struct {
	seq         int64
	placeholder bool
	reply       replyTombstone
	about       []removedRow
	reports     reportsChange
}

// tombstoneMessage deletes one message, in the channel's transaction, and
// tells the channel (publishTombstone). The files go through the port
// once the transaction has committed.
func (s *Service) tombstoneMessage(ctx context.Context, msg messageRow, channel dbgen.Channel) error {
	fileIDs, err := s.q.ListAttachmentFileIDsForMessage(ctx, msg.ID)
	if err != nil {
		return fmt.Errorf("list attachments: %w", err)
	}
	var done tombstoned
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if _, err := qtx.LockChannel(ctx, channel.ID); err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
		var err error
		done, err = tombstoneLocked(ctx, qtx, msg, authctx.UserID(ctx))
		return err
	})
	if err != nil {
		return err
	}
	s.deleteMessageFiles(ctx, fileIDs)
	s.publishTombstone(ctx, msg, channel, done)
	if done.reports.changed {
		s.publishReportsChanged(ctx, spaceOf(channel), done.reports.soleAuthor)
	}
	return nil
}

// tombstoneLocked deletes one message inside a transaction that already
// holds the channel row, and closes an open report of it as removed by
// deletedBy (reports.go).
func tombstoneLocked(ctx context.Context, qtx *dbgen.Queries, msg messageRow, deletedBy string) (tombstoned, error) {
	var done tombstoned
	var err error
	if msg.ThreadRootID == nil {
		done.seq, done.placeholder, done.about, err = tombstoneTopLevel(ctx, qtx, msg.ChannelID, msg.ID)
	} else {
		done.reply, err = tombstoneReply(ctx, qtx, msg.ChannelID, msg)
		done.seq = done.reply.seq
	}
	if err != nil {
		return done, err
	}
	done.reports, err = closeReportsOfDeleted(ctx, qtx, []string{msg.ID}, deletedBy)
	return done, err
}

// publishTombstone tells the channel what the old client expects of a
// delete: message_deleted where the row vanished, message_updated for a
// root kept as a placeholder, and thread_changed when a reply's root
// keeps its summary; then message_deleted for the rows about a top-level
// message (its pin rows, a poll's closing row).
func (s *Service) publishTombstone(ctx context.Context, msg messageRow, channel dbgen.Channel, done tombstoned) {
	if msg.ThreadRootID == nil {
		s.publishTopLevelDelete(ctx, channel, msg.ID, done.seq, done.placeholder)
		s.publishRemoved(ctx, channel, done.about)
		return
	}
	rootID := *msg.ThreadRootID
	reply := done.reply
	s.publishChannel(ctx, channel, messageDeleted(msg.ID, channel, rootID, done.seq))
	if reply.rootGone {
		s.publishChannel(ctx, channel, messageDeleted(rootID, channel, "", reply.rootSeq))
	} else if ev := s.threadChanged(ctx, channel, rootID, reply.thread, reply.rootSeq); ev != nil {
		s.publishChannel(ctx, channel, ev)
	}
}

// publishTopLevelDelete is message_deleted for a top-level row that
// vanished, or message_updated for a root kept as a placeholder.
func (s *Service) publishTopLevelDelete(ctx context.Context, channel dbgen.Channel, messageID string, seq int64, placeholder bool) {
	if !placeholder {
		s.publishChannel(ctx, channel, messageDeleted(messageID, channel, "", seq))
		return
	}
	out, err := s.loadMessage(ctx, messageID, spaceOf(channel))
	if err != nil {
		slog.Default().Warn("delete: could not reload placeholder", "message_id", messageID, "err", err)
		return
	}
	s.publishChannel(ctx, channel, events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: out},
	}))
}

// tombstoneTopLevel tombstones a top-level message, and the rows about it
// after it, under the channel lock. It returns the tombstone's position,
// whether the row is kept as a placeholder (its thread has live replies,
// so it stays shown and the summary stays with it) and the rows about it.
func tombstoneTopLevel(ctx context.Context, qtx *dbgen.Queries, channelID, messageID string) (int64, bool, []removedRow, error) {
	replies, err := qtx.LockThread(ctx, messageID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return 0, false, nil, fmt.Errorf("lock thread: %w", err)
	}
	seq, err := tombstoneRow(ctx, qtx, channelID, messageID)
	if err != nil {
		return 0, false, nil, err
	}
	about, err := removeRowsAbout(ctx, qtx, channelID, messageID)
	if err != nil {
		return 0, false, nil, err
	}
	if replies > 0 {
		return seq, true, about, nil
	}
	return seq, false, about, hideRoot(ctx, qtx, channelID, messageID)
}

// replyTombstone is what deleting a reply did to the thread: the reply's
// own position, the root's new one (its summary changed, or it went), the
// summary when replies remain, and whether the root, a placeholder, went
// with its last reply.
type replyTombstone struct {
	seq      int64
	rootSeq  int64
	thread   *dbgen.Thread
	rootGone bool
}

// tombstoneReply tombstones a reply under the channel lock and recounts
// its root's summary over the live replies.
func tombstoneReply(ctx context.Context, qtx *dbgen.Queries, channelID string, msg messageRow) (replyTombstone, error) {
	var out replyTombstone
	rootID := *msg.ThreadRootID
	if _, err := qtx.LockThread(ctx, rootID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return out, fmt.Errorf("lock thread: %w", err)
	}
	// The root under the lock, while its thread still has this reply.
	root, err := qtx.GetMessage(ctx, rootID)
	if err != nil {
		return out, fmt.Errorf("load root: %w", err)
	}
	if out.seq, err = tombstoneRow(ctx, qtx, channelID, msg.ID); err != nil {
		return out, err
	}
	if msg.InChannel {
		if err := qtx.RecomputeChannelLastMessage(ctx, channelID); err != nil {
			return out, fmt.Errorf("recompute channel: %w", err)
		}
	}
	recounted, err := qtx.RecomputeThread(ctx, rootID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return out, fmt.Errorf("recount thread: %w", err)
	}
	if err == nil && recounted.ReplyCount > 0 {
		// The root's summary changed with it.
		out.thread = &recounted
		out.rootSeq, err = stampMessage(ctx, qtx, channelID, rootID)
		return out, err
	}
	if err := qtx.DeleteThreadSummary(ctx, rootID); err != nil {
		return out, fmt.Errorf("delete thread summary: %w", err)
	}
	if out.rootSeq, err = stampMessage(ctx, qtx, channelID, rootID); err != nil {
		return out, err
	}
	if root.DeletedAt == nil {
		// The summary under it went; the root itself stays.
		return out, nil
	}
	// The placeholder has nothing left to stand for.
	out.rootGone = true
	return out, hideRoot(ctx, qtx, channelID, rootID)
}

// hideRoot is what follows a top-level tombstone nobody is shown any
// more: the thread's mutes and read markers go, as a hard delete took
// them, so does a pin (a pinned row would be listed empty and kept from
// the sweep), and the channel's newest message is read again.
func hideRoot(ctx context.Context, qtx *dbgen.Queries, channelID, rootID string) error {
	if err := qtx.DeleteThreadViewerRows(ctx, rootID); err != nil {
		return fmt.Errorf("delete thread viewer rows: %w", err)
	}
	if _, err := qtx.UnpinMessage(ctx, rootID); err != nil {
		return fmt.Errorf("unpin hidden root: %w", err)
	}
	if err := qtx.RecomputeChannelLastMessage(ctx, channelID); err != nil {
		return fmt.Errorf("recompute channel: %w", err)
	}
	return nil
}

// threadTombstone is what Delete thread did, for the events that follow
// the commit: the root's position, its pin rows that went with it, and
// what it did to the open reports of the root and the replies.
type threadTombstone struct {
	rootSeq int64
	pinRows []removedRow
	reports reportsChange
}

// tombstoneThread is Delete thread's transaction: every live reply and
// then the root, each with its own seq, then the root's pin rows, the
// summary dropped, the thread's viewer rows gone. A root that is a
// placeholder already is only stamped, since it vanishes; its pin rows
// usually went when it became one, and any still live go now. Open
// reports of the rows close as removed by deletedBy. It returns the
// root's position, the pin rows and the reports that closed.
func tombstoneThread(ctx context.Context, qtx *dbgen.Queries, channelID string, root messageRow, deletedBy string) (threadTombstone, error) {
	var out threadTombstone
	if _, err := qtx.LockChannel(ctx, channelID); err != nil {
		return out, fmt.Errorf("lock channel: %w", err)
	}
	if _, err := qtx.LockThread(ctx, root.ID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return out, fmt.Errorf("lock thread: %w", err)
	}
	replies, err := qtx.ListLiveThreadReplies(ctx, root.ID)
	if err != nil {
		return out, fmt.Errorf("list replies: %w", err)
	}
	for _, replyID := range replies {
		if _, err := tombstoneRow(ctx, qtx, channelID, replyID); err != nil {
			return out, err
		}
	}
	if root.DeletedAt == nil {
		out.rootSeq, err = tombstoneRow(ctx, qtx, channelID, root.ID)
	} else {
		out.rootSeq, err = stampMessage(ctx, qtx, channelID, root.ID)
	}
	if err != nil {
		return out, err
	}
	if out.reports, err = closeReportsOfDeleted(ctx, qtx, append(replies, root.ID), deletedBy); err != nil {
		return out, err
	}
	if out.pinRows, err = removeRowsAbout(ctx, qtx, channelID, root.ID); err != nil {
		return out, err
	}
	if err := qtx.DeleteThreadSummary(ctx, root.ID); err != nil {
		return out, fmt.Errorf("delete thread summary: %w", err)
	}
	return out, hideRoot(ctx, qtx, channelID, root.ID)
}
