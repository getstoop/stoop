package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/pbtime"
	"github.com/getstoop/stoop/internal/rowid"
	"github.com/getstoop/stoop/internal/text"
)

const (
	maxMessageLen   = 4000
	defaultPageSize = 50
	maxPageSize     = 100
)

// clampPageSize is the requested page size, or fallback when it is zero or
// negative, and never more than maximum.
func clampPageSize(requested, fallback, maximum int32) int32 {
	if requested <= 0 {
		return fallback
	}
	return min(requested, maximum)
}

var lineEndings = strings.NewReplacer("\r\n", "\n", "\r", "\n")

// normaliseLineEndings ends every line in \n, as the composer does on
// paste, so stored content splits into lines the same way everywhere.
func normaliseLineEndings(content string) string {
	return lineEndings.Replace(content)
}

// refuseNul refuses content holding a NUL, which Postgres text can't store.
func refuseNul(content string) error {
	if strings.ContainsRune(content, 0) {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("message can't contain a NUL character"))
	}
	return nil
}

// lastID sorts after every row id, for a query that takes the replies
// before one not yet written.
const lastID = "ffffffff-ffff-ffff-ffff-ffffffffffff"

func (s *Service) SendMessage(ctx context.Context, req *connect.Request[chatv1.SendMessageRequest]) (*connect.Response[chatv1.SendMessageResponse], error) {
	return s.sendMessage(ctx, req, nil)
}

func (s *Service) sendMessage(ctx context.Context, req *connect.Request[chatv1.SendMessageRequest], draft *creationDraft) (*connect.Response[chatv1.SendMessageResponse], error) {
	userID := authctx.UserID(ctx)
	content := normaliseLineEndings(req.Msg.Content)
	if err := refuseNul(content); err != nil {
		return nil, err
	}
	// Text is optional when there are attachments, and blank text is none;
	// the length cap always applies.
	if strings.TrimSpace(content) == "" {
		content = ""
	}
	if (content == "" && len(req.Msg.AttachmentIds) == 0) || writtenLength(content) > maxMessageLen {
		return nil, connect.NewError(connect.CodeInvalidArgument,
			fmt.Errorf("message must be 1-%d characters or carry an attachment", maxMessageLen))
	}
	channel, participants, err := s.writableChannel(ctx, req.Msg.ChannelId)
	if err != nil {
		return nil, err
	}
	alsoSend := req.Msg.AlsoSendToChannel
	if alsoSend && req.Msg.ThreadRootId == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument,
			errors.New("also_send_to_channel needs thread_root_id"))
	}
	var threadRoot *messageRow
	if rootID := req.Msg.ThreadRootId; rootID != "" {
		root, err := s.threadRootFor(ctx, channel, rootID)
		if err != nil {
			return nil, err
		}
		threadRoot = &root
	}
	if err := s.requirePostPolicy(ctx, channel); err != nil {
		return nil, err
	}
	previewing := s.linkPreviewsOn(ctx)
	attachments, err := s.claimAttachments(ctx, userID, channel, req.Msg.AttachmentIds)
	if err != nil {
		return nil, err
	}

	stored, targets, err := s.checkMentions(ctx, channel, participants, content)
	if err != nil {
		return nil, err
	}
	res, err := s.resolveMentions(ctx, channel, userID, targets)
	if err != nil {
		return nil, err
	}
	mentioned := res.userIDs

	// A reply must point at a message in this channel, and in the same
	// thread or the same timeline.
	var replyTo *string
	var parent *messageRow
	if replyID := req.Msg.ReplyToMessageId; replyID != "" {
		found, err := s.q.GetMessage(ctx, replyID)
		if err != nil {
			return nil, apierr.NotFoundOr(err, "message")
		}
		if found.ChannelID != channel.ID {
			return nil, connect.NewError(connect.CodeInvalidArgument,
				errors.New("can only reply to a message in the same channel"))
		}
		if err := checkQuote(found, threadRoot); err != nil {
			return nil, err
		}
		parent, replyTo = &found, &found.ID
	}

	// Read before anything is written: the event needs the authors.
	authorIDs := []string{userID}
	if parent != nil {
		authorIDs = append(authorIDs, parent.AuthorID)
	}
	if alsoSend {
		authorIDs = append(authorIDs, threadRoot.AuthorID)
	}
	// One directory call, before the transaction, for the authors and
	// everyone this message may tell (deactivated_recipients.go).
	lookup := append(append([]string{}, authorIDs...), mentioned...)
	if isDM(channel) {
		lookup = append(lookup, participants...)
	}
	if threadRoot != nil {
		inThread, err := s.q.ThreadParticipants(ctx, dbgen.ThreadParticipantsParams{RootID: threadRoot.ID, ReplyID: lastID})
		if err != nil {
			return nil, fmt.Errorf("thread participants: %w", err)
		}
		lookup = append(lookup, inThread...)
	}
	users, err := s.usersByID(ctx, lookup)
	if err != nil {
		return nil, fmt.Errorf("resolve authors: %w", err)
	}
	authors := make(map[string]*chatv1.MessageAuthor, len(authorIDs))
	for _, id := range authorIDs {
		if user, ok := users[id]; ok {
			authors[id] = authorOf(user)
		}
	}
	known := recipientsFrom(users)
	// A deactivated account named in the message keeps its token, which
	// renders as any mention does, and is told nothing.
	mentioned = known.active(mentioned)

	// Everything that belongs to the message lands together: a claim that
	// fails (file already used) must not leave a bare message behind.
	var row messageRow
	var linksToFetch []string
	var thread dbgen.Thread
	var rootSeq int64 // the root's position once its summary changed
	var threadMarker, channelMarker string
	var threadRootID *string
	var items []dbgen.ActivityItem
	if threadRoot != nil {
		threadRootID = &threadRoot.ID
	}
	err = s.inTxWith(ctx, func(tx pgx.Tx, qtx *dbgen.Queries) error {
		// The channel's next log position, and with it the channel row,
		// before anything else (seq.go).
		seq, err := qtx.NextChannelSeq(ctx, channel.ID)
		if err != nil {
			return fmt.Errorf("next channel seq: %w", err)
		}
		// threadRootFor read the root before the transaction; a delete
		// that committed since would have the reply recreate its thread.
		if threadRoot != nil {
			if _, err := liveMessage(ctx, qtx, threadRoot.ID); err != nil {
				return err
			}
		}
		created, err := qtx.CreateMessage(ctx, dbgen.CreateMessageParams{
			ID: rowid.New(), ChannelID: channel.ID, AuthorID: userID, Content: stored,
			MentionsEntireChannel: res.entireChannel, MentionsHere: res.here, ReplyToMessageID: replyTo,
			ThreadRootID: threadRootID, InChannel: threadRoot == nil || alsoSend, Seq: seq,
		})
		if err != nil {
			return fmt.Errorf("create message: %w", err)
		}
		row = messageRow(created)
		if draft != nil {
			if err := draft.insert(ctx, tx, row.ID); err != nil {
				return err
			}
		}
		if err := insertAttachments(ctx, qtx, row.ID, attachments); err != nil {
			return err
		}
		if previewing {
			if linksToFetch, err = s.recordLinks(ctx, qtx, row.ID, extractLinks(content)); err != nil {
				return fmt.Errorf("record links: %w", err)
			}
		}
		if len(mentioned) > 0 {
			if err := qtx.InsertMessageMentions(ctx, dbgen.InsertMessageMentionsParams{MessageID: row.ID, UserIds: mentioned}); err != nil {
				return fmt.Errorf("record mention: %w", err)
			}
		}
		// A thread reply leaves the channel's newest message and the
		// author's channel read marker alone: neither is about the thread,
		// unless it is also sent to the channel. The author has read the
		// thread up to their own reply, when they post from the app
		// (markThreadRead: a token reads nothing).
		if threadRoot != nil {
			if thread, err = qtx.RecordThreadReply(ctx, dbgen.RecordThreadReplyParams{
				RootID: threadRoot.ID, ReplyID: &row.ID, ReplyAt: &row.CreatedAt, AuthorID: userID,
			}); err != nil {
				return fmt.Errorf("record thread reply: %w", err)
			}
			// The root's summary changed with it.
			if rootSeq, err = stampMessage(ctx, qtx, channel.ID, threadRoot.ID); err != nil {
				return err
			}
			if threadMarker, err = markThreadRead(ctx, qtx, userID, channel.ID, threadRoot.ID, row.ID); err != nil {
				return err
			}
		}
		// The channel's newest message, and the author, posting from the
		// app, has of course read it, and everything above it, mentions
		// included (markChannelRead: a token reads nothing).
		if row.InChannel {
			if err := qtx.SetChannelLastMessage(ctx, dbgen.SetChannelLastMessageParams{ID: channel.ID, LastMessageID: &row.ID}); err != nil {
				return fmt.Errorf("bump channel: %w", err)
			}
			if channelMarker, err = markChannelRead(ctx, qtx, userID, channel.ID, row.ID); err != nil {
				return err
			}
		}
		// Last: at the most people this is the longest part of the
		// transaction.
		items, err = recordActivity(ctx, qtx, known, row, channel, participants, parent, mentioned)
		return err
	})
	if err != nil {
		return nil, err
	}

	// The message is saved: from here on nothing fails the send. Previews
	// read tokens as their current handles; without the current names, as
	// their saved ones.
	previewed := []string{row.Content}
	if parent != nil {
		previewed = append(previewed, parent.Content)
	}
	if alsoSend {
		previewed = append(previewed, threadRoot.Content)
	}
	names, err := s.mentionNames(ctx, previewed...)
	if err != nil {
		slog.Default().Warn("send: could not read mention names", "message_id", row.ID, "err", err)
	}
	msg := toProtoMessage(row, authors, mentioned, spaceOf(channel))
	if draft != nil {
		msg.CreationRevision = 1
	}
	msg.Attachments = toProtoAttachments(attachments)
	if parent != nil {
		msg.ReplyTo = replyRef(parent.ID, authors[parent.AuthorID], names.currentOf(&parent.Content), s.firstAttachmentName(ctx, parent.ID))
	}
	if alsoSend {
		roots := map[string]dbgen.ThreadRootRefsRow{threadRoot.ID: {
			ID: threadRoot.ID, AuthorID: threadRoot.AuthorID, Content: names.current(threadRoot.Content),
		}}
		msg.ThreadRoot = s.threadRootRef(ctx, threadRoot.ID, roots, authors)
	}
	// Cached link previews go out with the message itself; ones still to
	// be fetched arrive later as MessageUpdated.
	if previewing {
		if previews, err := s.linkPreviewsByMessage(ctx, []string{row.ID}); err == nil {
			msg.LinkPreviews = previews[row.ID].previews
		}
	}
	if isDM(channel) {
		s.reopenDM(ctx, channel)
	}
	// The author's markers first, when the post moved them (a session's
	// alone), so their devices hold the marker by the time the message
	// lands and show it read.
	s.publishChannelRead(userID, channel, channelMarker)
	if threadRoot != nil {
		s.publishThreadRead(userID, channel, threadRoot.ID, threadMarker)
	}
	// Everyone who can see the channel receives the event; clients filter
	// by channel_id. The sender's own client receives it too — one code path.
	s.publishTo(channel, participants, events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageCreated{MessageCreated: msg},
	}))
	if threadRoot != nil {
		if ev := s.threadChanged(ctx, channel, threadRoot.ID, &thread, rootSeq); ev != nil {
			s.publishTo(channel, participants, ev)
		}
	}
	previewedRow := row
	previewedRow.Content = names.current(row.Content)
	firstAttachment := ""
	if len(attachments) > 0 {
		firstAttachment = attachments[0].label()
	}
	s.publishActivity(items, previewedRow, msg.Author, firstAttachment)
	if previewing {
		s.unfurlLater(row.ID, userID, channel.ID, linksToFetch)
	}

	return connect.NewResponse(&chatv1.SendMessageResponse{Message: msg}), nil
}

func (s *Service) ListMessages(ctx context.Context, req *connect.Request[chatv1.ListMessagesRequest]) (*connect.Response[chatv1.ListMessagesResponse], error) {
	channel, err := s.accessChannel(ctx, req.Msg.ChannelId)
	if err != nil {
		return nil, err
	}
	if err := requireChannelAction(ctx, channel, authctx.MessagesRead, authctx.DMsRead); err != nil {
		return nil, err
	}

	limit := clampPageSize(req.Msg.Limit, defaultPageSize, maxPageSize)
	page, err := s.pagerFor(ctx, channel, req.Msg.ThreadId)
	if err != nil {
		return nil, err
	}

	var (
		rows               []dbgen.MessageWithReply
		hasOlder, hasNewer bool
		openThread         string
	)
	switch {
	case req.Msg.BeforeId != "" && req.Msg.AfterId != "",
		req.Msg.AroundId != "" && (req.Msg.BeforeId != "" || req.Msg.AfterId != ""):
		return nil, connect.NewError(connect.CodeInvalidArgument,
			errors.New("before_id, after_id and around_id are mutually exclusive"))

	case req.Msg.AfterId != "":
		// Forward paging: the oldest `limit` messages newer than after_id.
		after, err := page.after(req.Msg.AfterId, false, limit+1)
		if err != nil {
			return nil, fmt.Errorf("list messages: %w", err)
		}
		rows, hasNewer = trimPage(after, limit)
		hasOlder = true

	case req.Msg.AroundId != "":
		// A window centred on one message, which must be in this channel
		// (or this thread). A reply that shows only in its thread centres
		// the channel on its root and names the thread to open.
		target, err := s.q.GetMessage(ctx, req.Msg.AroundId)
		centre := req.Msg.AroundId
		switch {
		case err != nil || target.ChannelID != req.Msg.ChannelId:
			return nil, connect.NewError(connect.CodeNotFound, errors.New("message not found"))
		case page.holds(target):
		case req.Msg.ThreadId == "" && target.ThreadRootID != nil:
			openThread = *target.ThreadRootID
			centre = openThread
		default:
			return nil, connect.NewError(connect.CodeNotFound, errors.New("message not found"))
		}
		older := limit / 2
		newer := limit - older // includes the target itself
		before, err := page.before(&centre, older+1)
		if err != nil {
			return nil, fmt.Errorf("list messages: %w", err)
		}
		after, err := page.after(centre, true, newer+1)
		if err != nil {
			return nil, fmt.Errorf("list messages: %w", err)
		}
		before, hasOlder = trimPage(before, older)
		after, hasNewer = trimPage(after, newer)
		slices.Reverse(before)
		rows = append(before, after...)

	default:
		var before *string
		if req.Msg.BeforeId != "" {
			before = &req.Msg.BeforeId
		}
		var err error
		rows, err = page.before(before, limit+1)
		if err != nil {
			return nil, fmt.Errorf("list messages: %w", err)
		}
		rows, hasOlder = trimPage(rows, limit)
		hasNewer = before != nil
		slices.Reverse(rows)
	}

	messages, err := s.hydrateMessages(ctx, spaceOf(channel), rows)
	if err != nil {
		return nil, err
	}
	if err := s.addThreadViewerStates(ctx, messages); err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.ListMessagesResponse{
		Messages: messages, HasOlder: hasOlder, HasNewer: hasNewer, ThreadRootId: openThread,
		ChannelSeq: channel.Seq, RetentionFloorId: s.retentionFloorID(ctx, time.Now()),
	}), nil
}

// trimPage cuts rows, read with a limit one above the page's, to the page,
// and says whether there was a row beyond it: a page that is exactly full
// has nothing after it unless that row came back.
func trimPage(rows []dbgen.MessageWithReply, limit int32) ([]dbgen.MessageWithReply, bool) {
	if int32(len(rows)) <= limit {
		return rows, false
	}
	return rows[:limit], true
}

// pager pages one timeline: a channel's, or one thread's replies.
type pager struct {
	before func(beforeID *string, limit int32) ([]dbgen.MessageWithReply, error)
	after  func(afterID string, inclusive bool, limit int32) ([]dbgen.MessageWithReply, error)
	holds  func(messageRow) bool
}

// pagerFor is the channel's timeline, or the thread under rootID when it
// is set; a root that is not a top-level message in the channel is
// NotFound, like a message that does not exist.
func (s *Service) pagerFor(ctx context.Context, channel dbgen.Channel, rootID string) (pager, error) {
	if rootID == "" {
		return pager{
			before: func(beforeID *string, limit int32) ([]dbgen.MessageWithReply, error) {
				return s.q.ListMessagesBefore(ctx, dbgen.ListMessagesBeforeParams{ChannelID: channel.ID, BeforeID: beforeID, Limit: limit})
			},
			after: func(afterID string, inclusive bool, limit int32) ([]dbgen.MessageWithReply, error) {
				return s.q.ListMessagesAfter(ctx, dbgen.ListMessagesAfterParams{ChannelID: channel.ID, AfterID: afterID, Inclusive: inclusive, Limit: limit})
			},
			holds: func(m messageRow) bool { return m.InChannel },
		}, nil
	}
	root, err := s.q.GetMessage(ctx, rootID)
	if err != nil || root.ChannelID != channel.ID || root.ThreadRootID != nil {
		return pager{}, connect.NewError(connect.CodeNotFound, errors.New("thread not found"))
	}
	return pager{
		before: func(beforeID *string, limit int32) ([]dbgen.MessageWithReply, error) {
			return s.q.ListThreadBefore(ctx, dbgen.ListThreadBeforeParams{RootID: root.ID, BeforeID: beforeID, Limit: limit})
		},
		after: func(afterID string, inclusive bool, limit int32) ([]dbgen.MessageWithReply, error) {
			return s.q.ListThreadAfter(ctx, dbgen.ListThreadAfterParams{RootID: root.ID, AfterID: afterID, Inclusive: inclusive, Limit: limit})
		},
		holds: func(m messageRow) bool { return m.ThreadRootID != nil && *m.ThreadRootID == root.ID },
	}, nil
}

// messageRow is a messages row without its search vector, which the
// queries leave out (queries/chat/messages.sql). The other queries' row
// types convert to it.
type messageRow = dbgen.GetMessageRow

// listedMessage is the message in a list row, without the reply columns.
func listedMessage(row dbgen.MessageWithReply) messageRow {
	return messageRow{
		ID: row.ID, ChannelID: row.ChannelID, AuthorID: row.AuthorID, Content: row.Content,
		CreatedAt: row.CreatedAt, MentionsEntireChannel: row.MentionsEntireChannel,
		ReplyToMessageID: row.ReplyToMessageID, MentionsHere: row.MentionsHere, EditedAt: row.EditedAt,
		ThreadRootID: row.ThreadRootID, InChannel: row.InChannel, DeletedAt: row.DeletedAt, Seq: row.Seq,
		Kind: row.Kind, Data: row.Data, Quiet: row.Quiet, ReferenceMessageID: row.ReferenceMessageID,
	}
}

// hydrateMessages turns rows into protos, in the same order, with authors,
// mentions, reactions, attachments, link previews, reply quotes, thread
// summaries, a system message's people and the message it is about, a
// poll's votes, and an event's row and answers.
func (s *Service) hydrateMessages(ctx context.Context, spaceID string, rows []dbgen.MessageWithReply) ([]*chatv1.Message, error) {
	authorIDs := make([]string, 0, len(rows))
	seen := map[string]bool{}
	addAuthor := func(id string) {
		if id != "" && !seen[id] {
			seen[id] = true
			authorIDs = append(authorIDs, id)
		}
	}
	// Each system row's event, decoded once.
	rowEvents := make([]systemEvent, len(rows))
	for index, row := range rows {
		addAuthor(row.AuthorID)
		if row.ReplyAuthorID != nil {
			addAuthor(*row.ReplyAuthorID)
		}
		for _, id := range row.ThreadRecentAuthorIds {
			addAuthor(id)
		}
		if row.Kind != 0 {
			rowEvents[index] = storedEvent(row.ID, row.Kind, row.Data)
		}
		if row.ReferenceAuthorID != nil {
			addAuthor(*row.ReferenceAuthorID)
		}
	}
	// Before the events' people are gathered: a poll's voters are people.
	if err := s.addPollVotes(ctx, rows, rowEvents); err != nil {
		return nil, err
	}
	// And so are an event's responders and whoever cancelled it.
	if err := s.addEventState(ctx, rows, rowEvents); err != nil {
		return nil, err
	}
	for _, event := range rowEvents {
		if event != nil {
			for _, id := range event.people() {
				addAuthor(id)
			}
		}
	}
	roots, err := s.threadRootsOf(ctx, rows)
	if err != nil {
		return nil, err
	}
	for _, root := range roots {
		if root.DeletedAt == nil {
			addAuthor(root.AuthorID)
		}
	}
	authors, err := s.resolveAuthors(ctx, authorIDs)
	if err != nil {
		return nil, err
	}
	messageIDs := make([]string, len(rows))
	for index, row := range rows {
		messageIDs[index] = row.ID
	}
	mentions, err := s.mentionsByMessage(ctx, messageIDs)
	if err != nil {
		return nil, err
	}
	reactions, err := s.reactionsByMessage(ctx, messageIDs)
	if err != nil {
		return nil, err
	}
	attachments, err := s.attachmentsByMessage(ctx, messageIDs)
	if err != nil {
		return nil, err
	}
	previews, err := s.linkPreviewsByMessage(ctx, messageIDs)
	if err != nil {
		return nil, err
	}
	pinned, err := s.pinnedByMessage(ctx, messageIDs)
	if err != nil {
		return nil, err
	}
	// Quoted and referenced messages without text preview as their first
	// attachment.
	var replyFileIDs []string
	for _, row := range rows {
		if row.ReplyFirstFileID != "" {
			replyFileIDs = append(replyFileIDs, row.ReplyFirstFileID)
		}
		if row.ReferenceFirstFileID != "" {
			replyFileIDs = append(replyFileIDs, row.ReferenceFirstFileID)
		}
	}
	replyFiles, err := s.fileRecords(ctx, replyFileIDs)
	if err != nil {
		return nil, err
	}

	names, err := s.mentionNames(ctx, previewedContents(rows, roots)...)
	if err != nil {
		return nil, err
	}
	for id, root := range roots {
		root.Content = names.current(root.Content)
		roots[id] = root
	}

	revisions, err := s.creationRevisions(ctx, messageIDs)
	if err != nil {
		return nil, err
	}
	messages := make([]*chatv1.Message, len(rows))
	rootRefs := map[string]*chatv1.ReplyRef{}
	for index, row := range rows {
		message := toProtoMessage(listedMessage(row), authors, mentions[row.ID], spaceID)
		message.CreationRevision = revisions[row.ID]
		message.Event = eventProto(row.Kind, rowEvents[index], authors)
		message.Reactions = reactions[row.ID]
		message.Attachments = attachments[row.ID]
		message.LinkPreviews = previews[row.ID].previews
		message.DismissedLinkUrls = previews[row.ID].dismissed
		message.Pinned = pinned[row.ID]
		message.Thread = toProtoThread(row.ThreadReplyCount, row.ThreadLastReplyAt, row.ThreadRecentAuthorIds, authors)
		if row.InChannel && row.ThreadRootID != nil {
			ref, ok := rootRefs[*row.ThreadRootID]
			if !ok { // once per root, however many of its replies the page holds
				ref = s.threadRootRef(ctx, *row.ThreadRootID, roots, authors)
				rootRefs[*row.ThreadRootID] = ref
			}
			message.ThreadRoot = ref
		}
		if row.ReplyToMessageID != nil {
			var author *chatv1.MessageAuthor
			if row.ReplyAuthorID != nil {
				author = authors[*row.ReplyAuthorID]
			}
			message.ReplyTo = replyRef(*row.ReplyToMessageID, author, names.currentOf(row.ReplyContent), replyFiles[row.ReplyFirstFileID].label())
		}
		if row.ReferenceMessageID != nil {
			// An author is what says the message is still there: its excerpt
			// can be empty (an empty code block), so a live one always has one.
			var author *chatv1.MessageAuthor
			if row.ReferenceAuthorID != nil {
				author = authorOrUnknown(authors, *row.ReferenceAuthorID)
			}
			message.Reference = excerptRef(*row.ReferenceMessageID, author, referenceKind(row), names, row.ReferenceContent, replyFiles[row.ReferenceFirstFileID].label())
		}
		messages[index] = message
	}
	return messages, nil
}

// previewedContents is every content a page of messages previews: its
// reply quotes, the messages its system rows are about, and its thread
// roots.
func previewedContents(rows []dbgen.MessageWithReply, roots map[string]dbgen.ThreadRootRefsRow) []string {
	contents := make([]string, 0, len(rows)+len(roots))
	for _, row := range rows {
		if row.ReplyContent != nil {
			contents = append(contents, *row.ReplyContent)
		}
		if row.ReferenceContent != nil && holdsTokens(referenceKind(row)) {
			contents = append(contents, *row.ReferenceContent)
		}
	}
	for _, root := range roots {
		contents = append(contents, root.Content)
	}
	return contents
}

// loadMessage reads one message and hydrates it, for the events that resend
// a message after it changes.
func (s *Service) loadMessage(ctx context.Context, messageID, spaceID string) (*chatv1.Message, error) {
	row, err := s.q.GetMessageWithReply(ctx, messageID)
	if err != nil {
		return nil, fmt.Errorf("load message: %w", err)
	}
	messages, err := s.hydrateMessages(ctx, spaceID, []dbgen.MessageWithReply{row})
	if err != nil {
		return nil, err
	}
	return messages[0], nil
}

func (s *Service) EditMessage(ctx context.Context, req *connect.Request[chatv1.EditMessageRequest]) (*connect.Response[chatv1.EditMessageResponse], error) {
	content := normaliseLineEndings(req.Msg.Content)
	previewing := s.linkPreviewsOn(ctx)
	if err := refuseNul(content); err != nil {
		return nil, err
	}
	if strings.TrimSpace(content) == "" || writtenLength(content) > maxMessageLen {
		return nil, connect.NewError(connect.CodeInvalidArgument,
			fmt.Errorf("message must be 1-%d characters", maxMessageLen))
	}
	msg, err := s.q.GetMessage(ctx, req.Msg.MessageId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "message")
	}
	if msg.DeletedAt != nil {
		return nil, placeholderError()
	}
	if msg.AuthorID != authctx.UserID(ctx) {
		return nil, connect.NewError(connect.CodePermissionDenied,
			errors.New("you can only edit your own messages"))
	}
	// Authorship is not enough: a kicked, banned or blocked author is
	// still the author, and an edit republishes the message and unfurls
	// its links.
	channel, participants, err := s.writableChannel(ctx, msg.ChannelID)
	if err != nil {
		return nil, err
	}
	// After the access checks, so the refusal tells only someone who may
	// write here that the row is a system message.
	if err := refuseSystemRow(msg); err != nil {
		return nil, err
	}
	// Editing is posting again: a member's old message in what is now an
	// announcement channel stays as it was, though they may delete it.
	if err := s.requirePostPolicy(ctx, channel); err != nil {
		return nil, err
	}
	// Tokens are checked but nobody new is told on an edit: no new
	// activity, and the original recipients stay recorded. Links are
	// recorded again: the previews follow the text, and land with it.
	stored, _, err := s.checkMentions(ctx, channel, participants, content)
	if err != nil {
		return nil, err
	}
	var linksToFetch []string
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if _, err := stampMessage(ctx, qtx, channel.ID, msg.ID); err != nil {
			return err
		}
		if _, err := qtx.UpdateMessageContent(ctx, dbgen.UpdateMessageContentParams{ID: msg.ID, Content: stored}); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return placeholderError()
			}
			return fmt.Errorf("edit message: %w", err)
		}
		if previewing {
			if linksToFetch, err = s.recordLinks(ctx, qtx, msg.ID, extractLinks(content)); err != nil {
				return fmt.Errorf("record links: %w", err)
			}
		} else if err := s.dropRemovedLinks(ctx, qtx, msg.ID, extractLinks(content)); err != nil {
			return fmt.Errorf("drop removed links: %w", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	// The edit is saved: a failed reload answers with no message and
	// sends no event, rather than reporting the save as failed.
	out, err := s.loadMessage(ctx, msg.ID, spaceOf(channel))
	if err != nil {
		slog.Default().Warn("edit: could not reload message", "message_id", msg.ID, "err", err)
	} else {
		s.publishTo(channel, participants, events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: out},
		}))
	}
	if previewing {
		s.unfurlLater(msg.ID, msg.AuthorID, channel.ID, linksToFetch)
	}
	return connect.NewResponse(&chatv1.EditMessageResponse{Message: out}), nil
}

func (s *Service) DeleteMessage(ctx context.Context, req *connect.Request[chatv1.DeleteMessageRequest]) (*connect.Response[chatv1.DeleteMessageResponse], error) {
	msg, err := s.q.GetMessage(ctx, req.Msg.MessageId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "message")
	}
	channel, err := s.q.GetChannel(ctx, msg.ChannelID)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "channel")
	}
	mine := msg.AuthorID == authctx.UserID(ctx)
	switch {
	case !authorDeletes(msg):
		// A system row is moderation's alone, its author's included: an
		// admin may remove the text it carries (a topic, a channel name),
		// and nobody may erase the record of their own action. A kind
		// marked authorDeletes (a poll) is not caught here: it is deleted
		// as a message is, by its author or a moderator.
		// A DM has no moderator, so nobody: the same answer as for
		// someone else's message there.
		if isDM(channel) {
			return nil, connect.NewError(connect.CodePermissionDenied,
				errors.New("you can only delete your own messages"))
		}
		if err := s.requireOnMessageIn(ctx, channel, authctx.MessagesModerate); err != nil {
			return nil, err
		}
	case !mine:
		// In a DM there is no moderator: each person deletes only their own.
		if isDM(channel) {
			return nil, connect.NewError(connect.CodePermissionDenied,
				errors.New("you can only delete your own messages"))
		}
		if err := s.requireOnMessageIn(ctx, channel, authctx.MessagesModerate); err != nil {
			return nil, err
		}
	default:
		if err := requireChannelAction(ctx, channel, authctx.MessagesPost, authctx.DMsPost); err != nil {
			return nil, err
		}
		if err := s.requireChannelMember(ctx, channel.ID); err != nil {
			return nil, err
		}
		// An event that is upcoming or happening is cancelled, not deleted.
		if err := s.eventCardDeletable(ctx, msg, channel); err != nil {
			return nil, err
		}
	}
	// A placeholder is a tombstone already: it goes with its last reply.
	if msg.DeletedAt == nil {
		if err := s.tombstoneMessage(ctx, msg, channel); err != nil {
			return nil, err
		}
	}
	return connect.NewResponse(&chatv1.DeleteMessageResponse{}), nil
}

// replyRef builds the quote snapshot; a deleted original leaves only the
// ID. firstAttachment names the original's first file, the preview when
// it has no text.
func replyRef(id string, author *chatv1.MessageAuthor, content *string, firstAttachment string) *chatv1.ReplyRef {
	ref := &chatv1.ReplyRef{MessageId: id, Author: author}
	if content != nil {
		ref.Preview = text.Truncate(previewText(*content, firstAttachment), previewLen)
	}
	return ref
}

// referenceKind is the kind of the message a system row is about; 0 when
// that message is gone.
func referenceKind(row dbgen.MessageWithReply) int16 {
	if row.ReferenceKind == nil {
		return 0
	}
	return *row.ReferenceKind
}

// excerptRef is replyRef for the message a system row is about, which
// may be a poll or an event's card: its excerpt is worded by kind
// (previewOf). No data: nothing is about an event's change line.
func excerptRef(id string, author *chatv1.MessageAuthor, kind int16, names mentionNames, content *string, firstAttachment string) *chatv1.ReplyRef {
	ref := &chatv1.ReplyRef{MessageId: id, Author: author}
	if content != nil {
		ref.Preview = names.preview(kind, nil, *content, firstAttachment)
	}
	return ref
}

// firstAttachmentName resolves a message's first attachment name for a
// preview; "" when it has none (or the port isn't wired).
func (s *Service) firstAttachmentName(ctx context.Context, messageID string) string {
	ids, err := s.q.ListAttachmentFileIDsForMessage(ctx, messageID)
	if err != nil || len(ids) == 0 {
		return ""
	}
	records, err := s.fileRecords(ctx, ids[:1])
	if err != nil {
		return ""
	}
	return records[ids[0]].label()
}

// toProtoMessage is the row's own columns. What other rows add
// (attachments, the reply quote, a system message's event and reference)
// is hydrateMessages' work.
func toProtoMessage(row messageRow, authors map[string]*chatv1.MessageAuthor, mentions []string, spaceID string) *chatv1.Message {
	out := &chatv1.Message{
		Id: row.ID, ChannelId: row.ChannelID, Author: authorOrUnknown(authors, row.AuthorID),
		Content: row.Content, CreatedAt: timestamppb.New(row.CreatedAt),
		MentionUserIds: mentions, SpaceId: spaceID,
		MentionsEntireChannel: row.MentionsEntireChannel, MentionsHere: row.MentionsHere,
		InChannel: row.InChannel, Deleted: row.DeletedAt != nil, Seq: row.Seq,
		Quiet: row.Quiet,
	}
	if row.ThreadRootID != nil {
		out.ThreadRootId = *row.ThreadRootID
	}
	out.EditedAt = pbtime.OrNil(row.EditedAt)
	return out
}
