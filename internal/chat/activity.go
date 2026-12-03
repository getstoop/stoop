package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/pbtime"
	"github.com/getstoop/stoop/internal/rowid"
	"github.com/getstoop/stoop/internal/text"
)

const (
	activityKindMention = "mention"
	activityKindReply   = "reply"
	activityKindDM      = "dm"
	// Thread replies, one unread entry per thread (messaging.md → Threads).
	activityKindThreadReply = "thread_reply"
	previewLen              = 140
)

// recordActivity tells the people a new message concerns: mentions, then
// the reply target, then a thread's root author and earlier repliers,
// then DM participants. The message is already saved and published, so a
// failure here is logged and the send still succeeds.
func (s *Service) recordActivity(ctx context.Context, msg messageRow, channel dbgen.Channel, participants []string, parent *messageRow, mentioned []string, author *chatv1.MessageAuthor, attachments []FileRecord) {
	about := alert{msg: msg, spaceID: channel.SpaceID, author: author}
	if len(attachments) > 0 {
		about.firstAttachment = attachments[0].label()
	}
	warn := func(step string, err error) {
		slog.Default().Warn("activity: could not record "+step, "message_id", msg.ID, "err", err)
	}
	if err := s.recordMentions(ctx, about, mentioned); err != nil {
		warn("mentions", err)
	}
	told := map[string]bool{msg.AuthorID: true}
	for _, id := range mentioned {
		told[id] = true
	}
	if parent != nil {
		if err := s.recordReply(ctx, about, parent.AuthorID, mentioned); err != nil {
			warn("reply", err)
		}
		told[parent.AuthorID] = true
	}
	if msg.ThreadRootID != nil {
		threadTold, err := s.recordThreadReply(ctx, about, *msg.ThreadRootID, told)
		if err != nil {
			warn("thread reply", err)
		}
		for _, id := range threadTold {
			told[id] = true
		}
	}
	if isDM(channel) {
		if err := s.recordDM(ctx, about, participants, told); err != nil {
			warn("dm", err)
		}
	}
}

// recordThreadReply tells the people in a thread who haven't muted it
// about a new reply, unless an earlier step already told them, as one
// thread_reply entry per thread while unread. It returns who it told.
func (s *Service) recordThreadReply(ctx context.Context, about alert, rootID string, told map[string]bool) ([]string, error) {
	people, err := s.q.ThreadParticipants(ctx, dbgen.ThreadParticipantsParams{RootID: rootID, ReplyID: about.msg.ID})
	if err != nil {
		return nil, fmt.Errorf("thread participants: %w", err)
	}
	var recipients []string
	for _, id := range people {
		if !told[id] {
			recipients = append(recipients, id)
		}
	}
	about.kind, about.coalesce = activityKindThreadReply, true
	return recipients, s.notify(ctx, recipients, about)
}

// alert is one kind of activity item about a message, for its recipients.
type alert struct {
	kind            string
	msg             messageRow
	spaceID         *string
	author          *chatv1.MessageAuthor
	firstAttachment string
	// coalesce refreshes a recipient's unread item of the kind in the
	// channel instead of adding one.
	coalesce bool
}

// preview is the alert's excerpt of its message, whose content the
// caller has already put under current names.
func (about alert) preview() *string {
	preview := text.Truncate(previewOf(about.msg.Kind, about.msg.Content, about.firstAttachment), previewLen)
	return &preview
}

// recordMentions tells each mentioned member.
func (s *Service) recordMentions(ctx context.Context, about alert, mentioned []string) error {
	about.kind = activityKindMention
	return s.notify(ctx, mentioned, about)
}

// recordReply tells the replied-to author, unless they're the replier or
// were already @mentioned in the same message (one alert is enough).
func (s *Service) recordReply(ctx context.Context, about alert, parentAuthorID string, mentioned []string) error {
	if parentAuthorID == about.msg.AuthorID || slices.Contains(mentioned, parentAuthorID) {
		return nil
	}
	about.kind = activityKindReply
	return s.notify(ctx, []string{parentAuthorID}, about)
}

// recordDM tells a direct message's participants about a new message,
// less the ones in told: recordActivity puts the author there, and
// anyone an earlier step told about the same message (one alert is
// enough). A delivered reminder passes only the people it mentions, so
// the person who set it is told with the rest. See messaging.md → The DM
// feed collapses.
func (s *Service) recordDM(ctx context.Context, about alert, participants []string, told map[string]bool) error {
	var recipients []string
	for _, id := range participants {
		if !told[id] {
			recipients = append(recipients, id)
		}
	}
	about.kind, about.spaceID, about.coalesce = activityKindDM, nil, true
	return s.notify(ctx, recipients, about)
}

// notify writes the alert's activity items for the recipients, less any
// who blocked the author or can no longer read the channel (a quoted
// message's author who left), and delivers each live with its
// recipient's mute. Its query count does not grow with the recipients.
func (s *Service) notify(ctx context.Context, recipients []string, about alert) error {
	recipients, err := s.withoutBlockers(ctx, about.msg.AuthorID, recipients)
	if err != nil || len(recipients) == 0 {
		return err
	}
	if recipients, err = s.q.ChannelMembersAmong(ctx, dbgen.ChannelMembersAmongParams{
		UserIds: recipients, ChannelID: about.msg.ChannelID,
	}); err != nil {
		return fmt.Errorf("check readers: %w", err)
	}
	if len(recipients) == 0 {
		return nil
	}
	items, err := s.writeActivityItems(ctx, recipients, about)
	if err != nil {
		return err
	}
	muted, err := s.mutedAmong(ctx, recipients, about.msg.ChannelID, about.spaceID, about.msg.ThreadRootID)
	if err != nil {
		return err
	}
	for _, item := range items {
		s.bus.Publish(events.UserTopic(item.UserID), events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_ActivityItemCreated{
				ActivityItemCreated: &realtimev1.ActivityItemCreated{
					Item:   toProtoActivityItem(item, about.preview(), about.msg.ThreadRootID, about.author, muted[item.UserID]),
					UserId: item.UserID,
				},
			},
		}))
	}
	return nil
}

// writeActivityItems writes the alert's item for each recipient, holding
// the channel row as a send does (seq.go). A read moves the recipient's
// marker and reads the activity behind it under the same row
// (MarkChannelRead, MarkThreadRead, a send for its author), so of an item
// and a read at once one waits for the other: the item written second
// finds the marker and is born read, the read that is second finds the
// item. Without the row each could run from a snapshot the other was not
// yet in, and the item stay unread behind a marker that had passed it.
//
// The row also puts a channel's coalescing writes one after the other. A
// refresh gives the entry a new id; two at once would each read a
// recipient's unread entry from their own snapshot, and the second's
// UPDATE, waiting on the row, would re-check the id the first changed,
// match nothing and write nothing: a lost refresh. The ids are minted
// once the row is held, so the later writer's are the greater ones
// (clients ignore an arrival older than the entry they hold).
//
// Nothing that calls this may hold the channel row itself: this
// transaction is on its own connection and would wait for it for ever.
func (s *Service) writeActivityItems(ctx context.Context, recipients []string, about alert) ([]dbgen.ActivityItem, error) {
	mintIDs := func() []string {
		ids := make([]string, len(recipients))
		for index := range recipients {
			ids[index] = rowid.New()
		}
		return ids
	}
	var threadRootID *string
	if about.kind == activityKindThreadReply {
		threadRootID = about.msg.ThreadRootID
	}
	var items []dbgen.ActivityItem
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		// The weakest hold a read's and a send's both wait for.
		if _, err := qtx.LockChannelNoKey(ctx, about.msg.ChannelID); errors.Is(err, pgx.ErrNoRows) {
			return nil // the channel was deleted since the send
		} else if err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
		if !about.coalesce {
			var err error
			items, err = qtx.CreateActivityItems(ctx, dbgen.CreateActivityItemsParams{
				Ids: mintIDs(), UserIds: recipients, Kind: about.kind, SpaceID: about.spaceID,
				ChannelID: about.msg.ChannelID, MessageID: about.msg.ID, ActorID: about.msg.AuthorID,
			})
			return err
		}
		rows, err := qtx.UpsertUnreadActivityItems(ctx, dbgen.UpsertUnreadActivityItemsParams{
			Ids: mintIDs(), UserIds: recipients, Kind: about.kind, SpaceID: about.spaceID,
			ChannelID: about.msg.ChannelID, MessageID: about.msg.ID, ActorID: about.msg.AuthorID,
			ThreadRootID: threadRootID,
		})
		if err != nil {
			return err
		}
		items = make([]dbgen.ActivityItem, len(rows))
		for index, row := range rows {
			items[index] = dbgen.ActivityItem(row)
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("write %s activity items: %w", about.kind, err)
	}
	return items, nil
}

var errActivityNeedsReads = errors.New("reading activity needs reading messages and direct messages as well")

func (s *Service) ListActivity(ctx context.Context, req *connect.Request[chatv1.ListActivityRequest]) (*connect.Response[chatv1.ListActivityResponse], error) {
	userID := authctx.UserID(ctx)
	limit := clampPageSize(req.Msg.Limit, defaultPageSize, maxPageSize)
	var before *string
	if req.Msg.BeforeId != "" {
		before = &req.Msg.BeforeId
	}
	// Every item previews a message, from a space or a direct message, so
	// the feed needs both read grants beside activity.read. A session has
	// them; a token is only ever minted with all three together.
	if !authctx.Covers(ctx, authctx.MessagesRead) || !authctx.Covers(ctx, authctx.DMsRead) {
		return nil, connect.NewError(connect.CodePermissionDenied, errActivityNeedsReads)
	}
	rows, err := s.q.ListActivity(ctx, dbgen.ListActivityParams{UserID: userID, BeforeID: before, Limit: limit})
	if err != nil {
		return nil, fmt.Errorf("list activity: %w", err)
	}
	out, err := s.renderActivity(ctx, rows)
	if err != nil {
		return nil, err
	}
	unread, err := s.q.CountUnreadActivity(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("count unread: %w", err)
	}
	return connect.NewResponse(&chatv1.ListActivityResponse{
		Items: out, UnreadCount: int32(unread),
	}), nil
}

// renderActivity is the feed's rows as the client sees them: actors
// resolved, the preview from the message as it now reads.
func (s *Service) renderActivity(ctx context.Context, rows []dbgen.ListActivityRow) ([]*chatv1.ActivityItem, error) {
	actorIDs := make([]string, 0, len(rows))
	seen := map[string]bool{}
	for _, r := range rows {
		if !seen[r.ActivityItem.ActorID] {
			seen[r.ActivityItem.ActorID] = true
			actorIDs = append(actorIDs, r.ActivityItem.ActorID)
		}
	}
	actors, err := s.resolveAuthors(ctx, actorIDs)
	if err != nil {
		return nil, err
	}
	out := make([]*chatv1.ActivityItem, len(rows))
	var fileIDs []string
	for _, r := range rows {
		if r.MessageFirstFileID != "" {
			fileIDs = append(fileIDs, r.MessageFirstFileID)
		}
	}
	files, err := s.fileRecords(ctx, fileIDs)
	if err != nil {
		return nil, err
	}
	var contents []string
	for _, row := range rows {
		if row.MessageContent != nil && holdsTokens(row.MessageKind) {
			contents = append(contents, *row.MessageContent)
		}
	}
	names, err := s.mentionNames(ctx, contents...)
	if err != nil {
		return nil, err
	}
	for i, r := range rows {
		var preview *string
		if r.MessageContent != nil {
			shown := names.preview(r.MessageKind, *r.MessageContent, files[r.MessageFirstFileID].label())
			preview = &shown
		}
		out[i] = toProtoActivityItem(r.ActivityItem, preview, r.MessageThreadRootID, actors[r.ActivityItem.ActorID], r.Muted)
	}
	return out, nil
}

func (s *Service) MarkActivityRead(ctx context.Context, req *connect.Request[chatv1.MarkActivityReadRequest]) (*connect.Response[chatv1.MarkActivityReadResponse], error) {
	userID := authctx.UserID(ctx)
	if req.Msg.All {
		if err := s.q.MarkAllActivityRead(ctx, userID); err != nil {
			return nil, fmt.Errorf("mark all read: %w", err)
		}
	} else if len(req.Msg.Ids) > 0 {
		if err := s.q.MarkActivityRead(ctx, dbgen.MarkActivityReadParams{UserID: userID, Ids: req.Msg.Ids}); err != nil {
			return nil, fmt.Errorf("mark read: %w", err)
		}
	}
	unread, err := s.q.CountUnreadActivity(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("count unread: %w", err)
	}
	return connect.NewResponse(&chatv1.MarkActivityReadResponse{UnreadCount: int32(unread)}), nil
}

// toProtoActivityItem renders an activity item; preview is its message's
// excerpt, nil when the message is gone; threadRootID is the message's
// thread, if it is a reply in one; and muted is the recipient's
// effective mute for where it happened.
func toProtoActivityItem(item dbgen.ActivityItem, preview, threadRootID *string, actor *chatv1.MessageAuthor, muted bool) *chatv1.ActivityItem {
	if actor == nil {
		actor = unknownAuthor(item.ActorID)
	}
	kind := chatv1.ActivityKind_ACTIVITY_KIND_MENTION
	switch item.Kind {
	case activityKindReply:
		kind = chatv1.ActivityKind_ACTIVITY_KIND_REPLY
	case activityKindDM:
		kind = chatv1.ActivityKind_ACTIVITY_KIND_DM
	case activityKindThreadReply:
		kind = chatv1.ActivityKind_ACTIVITY_KIND_THREAD_REPLY
	}
	out := &chatv1.ActivityItem{
		Id: item.ID, Kind: kind,
		ChannelId: item.ChannelID, Actor: actor,
		CreatedAt: timestamppb.New(item.CreatedAt),
		Muted:     muted,
	}
	if item.SpaceID != nil {
		out.SpaceId = *item.SpaceID
	}
	if item.MessageID != nil {
		out.MessageId = *item.MessageID
	}
	if threadRootID != nil {
		out.ThreadRootId = *threadRootID
	}
	if preview != nil {
		out.Preview = *preview
	}
	out.ReadAt = pbtime.OrNil(item.ReadAt)
	return out
}

// mutedAmong is each recipient's effective mute for a channel: their own
// channel row or their own space row. spaceID is nil for a direct message.
func (s *Service) mutedAmong(ctx context.Context, userIDs []string, channelID string, spaceID, threadRootID *string) (map[string]bool, error) {
	mutedIDs, err := s.q.MutedAmong(ctx, dbgen.MutedAmongParams{UserIds: userIDs, ChannelID: channelID, SpaceID: spaceID, ThreadRootID: threadRootID})
	if err != nil {
		return nil, fmt.Errorf("muted among: %w", err)
	}
	muted := make(map[string]bool, len(mutedIDs))
	for _, id := range mutedIDs {
		muted[id] = true
	}
	return muted, nil
}
