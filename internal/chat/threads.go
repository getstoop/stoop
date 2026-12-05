package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/pbtime"
)

// errPlaceholder is a write aimed at a root kept as a placeholder.
// placeholderError wraps it, a fresh connect error per call since one
// carries mutable headers; a caller that needs to tell it apart matches
// it with errors.Is.
var errPlaceholder = errors.New("that message was deleted")

// placeholderError refuses anything but reading on a root kept as a
// placeholder.
func placeholderError() error {
	return connect.NewError(connect.CodeFailedPrecondition, errPlaceholder)
}

// threadRootFor checks that rootID can take a reply sent in channel: a
// top-level message in that channel, not a placeholder, and not in an
// announcement channel. docs/architecture/messaging.md → Threads.
func (s *Service) threadRootFor(ctx context.Context, channel dbgen.Channel, rootID string) (messageRow, error) {
	if channel.PostPolicy == postPolicyAdmins {
		return messageRow{}, connect.NewError(connect.CodeFailedPrecondition,
			fmt.Errorf("#%s is an announcement channel; it has no threads", channel.Name))
	}
	root, err := s.q.GetMessage(ctx, rootID)
	if err != nil {
		return messageRow{}, apierr.NotFoundOr(err, "message")
	}
	if root.ChannelID != channel.ID {
		return messageRow{}, connect.NewError(connect.CodeInvalidArgument,
			errors.New("a thread's root must be in the same channel"))
	}
	if root.ThreadRootID != nil {
		return messageRow{}, connect.NewError(connect.CodeInvalidArgument,
			errors.New("a reply in a thread can't start a thread"))
	}
	if root.DeletedAt != nil {
		return messageRow{}, placeholderError()
	}
	if err := refuseSystemRow(root); err != nil {
		return messageRow{}, err
	}
	return root, nil
}

// checkQuote enforces where a quoted message may be: inside the same
// thread for a thread reply, in the channel's timeline otherwise. A reply
// is its quote, so this is the one check for both, and neither may name a
// system row.
func checkQuote(parent messageRow, threadRoot *messageRow) error {
	if parent.DeletedAt != nil {
		return placeholderError()
	}
	if err := refuseSystemRow(parent); err != nil {
		return err
	}
	if threadRoot != nil {
		if parent.ID != threadRoot.ID && (parent.ThreadRootID == nil || *parent.ThreadRootID != threadRoot.ID) {
			return connect.NewError(connect.CodeInvalidArgument,
				errors.New("can only quote a message in the same thread"))
		}
		return nil
	}
	if !parent.InChannel {
		return connect.NewError(connect.CodeInvalidArgument,
			errors.New("can only quote a message in the channel"))
	}
	return nil
}

// toProtoThread is the summary shown under a root; nil when it has no
// replies.
func toProtoThread(count int32, lastReplyAt *time.Time, recentAuthorIDs []string, authors map[string]*chatv1.MessageAuthor) *chatv1.ThreadSummary {
	if count == 0 {
		return nil
	}
	summary := &chatv1.ThreadSummary{ReplyCount: count, LastReplyAt: pbtime.OrNil(lastReplyAt)}
	for _, id := range recentAuthorIDs {
		summary.RecentAuthors = append(summary.RecentAuthors, authorOrUnknown(authors, id))
	}
	return summary
}

// threadChanged is the event carrying a root's summary after a reply lands
// or goes, and rootSeq, the position that stamped the root for it; nil,
// logged, when the authors can't be resolved, since the reply is already
// saved.
func (s *Service) threadChanged(ctx context.Context, channel dbgen.Channel, rootID string, thread *dbgen.Thread, rootSeq int64) *realtimev1.ServerEvent {
	changed := &realtimev1.ThreadChanged{SpaceId: spaceOf(channel), ChannelId: channel.ID, RootMessageId: rootID, Seq: rootSeq}
	if thread != nil {
		authors, err := s.resolveAuthors(ctx, thread.RecentAuthorIds)
		if err != nil {
			slog.Default().Warn("thread: could not resolve authors", "root_id", rootID, "err", err)
			return nil
		}
		changed.Thread = toProtoThread(thread.ReplyCount, thread.LastReplyAt, thread.RecentAuthorIds, authors)
	}
	return events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ThreadChanged{ThreadChanged: changed},
	})
}

// messageDeleted tells the channel a row vanished; seq is the position the
// delete stamped it with.
func messageDeleted(messageID string, channel dbgen.Channel, threadRootID string, seq int64) *realtimev1.ServerEvent {
	return events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageDeleted{MessageDeleted: &realtimev1.MessageDeleted{
			MessageId: messageID, ChannelId: channel.ID, SpaceId: spaceOf(channel), ThreadRootId: threadRootID, Seq: seq,
		}},
	})
}

// DeleteThread deletes a root and every reply in its thread: moderation,
// so messages.moderate in the space, and never in a DM, which has no
// moderators. Every row becomes a tombstone in one transaction
// (tombstones.go); the channel hears message_deleted for the root, then
// for its pin rows.
func (s *Service) DeleteThread(ctx context.Context, req *connect.Request[chatv1.DeleteThreadRequest]) (*connect.Response[chatv1.DeleteThreadResponse], error) {
	root, err := s.q.GetMessage(ctx, req.Msg.MessageId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "message")
	}
	channel, err := s.q.GetChannel(ctx, root.ChannelID)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "channel")
	}
	if isDM(channel) {
		return nil, connect.NewError(connect.CodePermissionDenied,
			errors.New("direct messages have no moderators"))
	}
	if err := s.requireOnMessageIn(ctx, channel, authctx.MessagesModerate); err != nil {
		return nil, err
	}
	if root.ThreadRootID != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument,
			errors.New("that message is a reply, not a thread's root"))
	}
	// A system row has no thread, and deleting it here would pass it by
	// DeleteMessage's own rule.
	if err := refuseSystemRow(root); err != nil {
		return nil, err
	}
	fileIDs, err := s.q.ListThreadFileIDs(ctx, root.ID)
	if err != nil {
		return nil, fmt.Errorf("list attachments: %w", err)
	}
	var done threadTombstone
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		var err error
		done, err = tombstoneThread(ctx, qtx, channel.ID, root, authctx.UserID(ctx))
		return err
	})
	if err != nil {
		return nil, err
	}
	s.deleteMessageFiles(ctx, fileIDs)
	s.publishChannel(ctx, channel, messageDeleted(root.ID, channel, "", done.rootSeq))
	s.publishRemoved(ctx, channel, done.pinRows)
	if done.reports.changed {
		s.publishReportsChanged(ctx, spaceOf(channel), done.reports.soleAuthor)
	}
	return connect.NewResponse(&chatv1.DeleteThreadResponse{}), nil
}

// threadRootsOf reads the roots of the rows that are replies also sent to
// the channel, by id.
func (s *Service) threadRootsOf(ctx context.Context, rows []dbgen.MessageWithReply) (map[string]dbgen.ThreadRootRefsRow, error) {
	var ids []string
	for _, row := range rows {
		if row.InChannel && row.ThreadRootID != nil {
			ids = append(ids, *row.ThreadRootID)
		}
	}
	out := map[string]dbgen.ThreadRootRefsRow{}
	if len(ids) == 0 {
		return out, nil
	}
	found, err := s.q.ThreadRootRefs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("thread roots: %w", err)
	}
	for _, root := range found {
		out[root.ID] = root
	}
	return out, nil
}

// threadRootRef is the line on a reply also sent to the channel: its
// root's author and excerpt, or only the id once the root is a placeholder.
func (s *Service) threadRootRef(ctx context.Context, rootID string, roots map[string]dbgen.ThreadRootRefsRow, authors map[string]*chatv1.MessageAuthor) *chatv1.ReplyRef {
	root, ok := roots[rootID]
	if !ok || root.DeletedAt != nil {
		return &chatv1.ReplyRef{MessageId: rootID}
	}
	file := ""
	if root.Content == "" { // a root with only files previews its first
		file = s.firstAttachmentName(ctx, root.ID)
	}
	return replyRef(root.ID, authors[root.AuthorID], &root.Content, file)
}
