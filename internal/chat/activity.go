package chat

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"connectrpc.com/connect"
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
	activityKindMention = "mention"
	activityKindReply   = "reply"
	activityKindDM      = "dm"
	// A reply in a thread, for the people in it (messaging.md → Threads).
	activityKindThreadReply = "thread_reply"
	// A report of a message, for the space's moderators (report_activity.go).
	activityKindReport = "report"
	// A report of a person, for the server's admins (user_report_activity.go).
	activityKindUserReport = "user_report"
	previewLen             = 140
)

// recordActivity writes the items that tell the people a new message
// concerns: mentions, then the reply target, then a thread's root author
// and earlier repliers, then DM participants. A reply only in its thread
// in a direct message tells the thread's people, as in a space, and in a
// one-to-one conversation the other person too, whether or not they are
// in the thread yet: everything there is addressed to them. The rest of
// a group's members are not told (recordThreadReply). It runs inside the
// transaction that posts the message, which holds the channel row
// (seq.go), and a read takes that row too before it moves a marker: so
// the items are there for any read that can see the message, and a write
// that fails takes the message with it. It returns the items in that
// order, for publishActivity once the transaction has committed.
func recordActivity(ctx context.Context, qtx *dbgen.Queries, known resolvedRecipients, msg messageRow, channel dbgen.Channel, participants []string, parent *messageRow, mentioned []string) ([]dbgen.ActivityItem, error) {
	items, err := recordMentions(ctx, qtx, known, msg, channel, mentioned)
	if err != nil {
		return nil, err
	}
	told := map[string]bool{msg.AuthorID: true}
	for _, id := range mentioned {
		told[id] = true
	}
	// The replied-to author, unless they are the replier or were mentioned
	// in the same message: one alert is enough.
	if parent != nil && !told[parent.AuthorID] {
		replied, err := writeActivity(ctx, qtx, known, activityKindReply, msg, channel, []string{parent.AuthorID})
		if err != nil {
			return nil, err
		}
		items = append(items, replied...)
		told[parent.AuthorID] = true
	}
	threadOnly := msg.ThreadRootID != nil && !msg.InChannel
	if msg.ThreadRootID != nil {
		var pair []string
		if threadOnly && isDM(channel) && len(participants) == 2 {
			pair = participants
		}
		inThread, err := recordThreadReply(ctx, qtx, known, msg, channel, pair, told)
		if err != nil {
			return nil, err
		}
		items = append(items, inThread...)
	}
	if isDM(channel) && !threadOnly {
		inConversation, err := recordDM(ctx, qtx, known, msg, channel, participants, told)
		if err != nil {
			return nil, err
		}
		items = append(items, inConversation...)
	}
	return items, nil
}

// recordThreadReply tells the people in a thread who haven't muted it
// about a new reply, unless an earlier step already told them, as a
// thread_reply item each. pair is a one-to-one conversation's two people
// when the reply is only in the thread: both are told as if in it (the
// author is in told), so the other person hears of a thread they have
// not joined yet. It adds who it named to told.
func recordThreadReply(ctx context.Context, qtx *dbgen.Queries, known resolvedRecipients, msg messageRow, channel dbgen.Channel, pair []string, told map[string]bool) ([]dbgen.ActivityItem, error) {
	people, err := qtx.ThreadParticipants(ctx, dbgen.ThreadParticipantsParams{RootID: *msg.ThreadRootID, ReplyID: msg.ID})
	if err != nil {
		return nil, fmt.Errorf("thread participants: %w", err)
	}
	for _, id := range pair {
		if !slices.Contains(people, id) {
			people = append(people, id)
		}
	}
	recipients := notTold(people, told)
	for _, id := range recipients {
		told[id] = true
	}
	return writeActivity(ctx, qtx, known, activityKindThreadReply, msg, channel, recipients)
}

// recordMentions tells each mentioned member.
func recordMentions(ctx context.Context, qtx *dbgen.Queries, known resolvedRecipients, msg messageRow, channel dbgen.Channel, mentioned []string) ([]dbgen.ActivityItem, error) {
	return writeActivity(ctx, qtx, known, activityKindMention, msg, channel, mentioned)
}

// recordDM tells a direct message's participants about a new message in
// its timeline, less the ones in told: recordActivity puts the author
// there, and anyone an earlier step told about the same message (one
// alert is enough). A reply only in a thread is not the timeline's, and
// recordActivity does not ask. A delivered reminder passes only the
// people it mentions, so the person who set it is told with the rest.
// See messaging.md → One item per message.
func recordDM(ctx context.Context, qtx *dbgen.Queries, known resolvedRecipients, msg messageRow, channel dbgen.Channel, participants []string, told map[string]bool) ([]dbgen.ActivityItem, error) {
	return writeActivity(ctx, qtx, known, activityKindDM, msg, channel, notTold(participants, told))
}

// notTold is the ids that are not in told.
func notTold(ids []string, told map[string]bool) []string {
	var left []string
	for _, id := range ids {
		if !told[id] {
			left = append(left, id)
		}
	}
	return left
}

// writeActivity writes an item of kind about msg for each recipient, one
// per message, and returns them. It leaves out anyone who blocked the
// author, anyone who can no longer read the channel (a quoted message's
// author who left), anyone who muted the channel, its space or the
// message's thread: a muted place is not in Activity at all, and its
// items, never read, would never be swept. Those three are asked here,
// next to the write and under the channel row, rather than before the
// lock, where the wait for it would let a block, a leave or a mute land
// unseen. Its query count does not grow with the recipients. Last, it
// leaves out deactivated accounts, for the same reason as a mute, from
// what was resolved before the transaction (deactivated_recipients.go).
func writeActivity(ctx context.Context, qtx *dbgen.Queries, known resolvedRecipients, kind string, msg messageRow, channel dbgen.Channel, recipients []string) ([]dbgen.ActivityItem, error) {
	recipients, err := withoutBlockers(ctx, qtx, msg.AuthorID, recipients)
	if err != nil || len(recipients) == 0 {
		return nil, err
	}
	if recipients, err = qtx.ChannelMembersAmong(ctx, dbgen.ChannelMembersAmongParams{
		UserIds: recipients, ChannelID: channel.ID,
	}); err != nil {
		return nil, fmt.Errorf("check readers: %w", err)
	}
	if len(recipients) == 0 {
		return nil, nil
	}
	muted, err := mutedAmong(ctx, qtx, recipients, channel, msg.ThreadRootID)
	if err != nil {
		return nil, err
	}
	recipients = slices.DeleteFunc(recipients, func(id string) bool { return muted[id] })
	if recipients = known.active(recipients); len(recipients) == 0 {
		return nil, nil
	}
	ids := make([]string, len(recipients))
	for index := range recipients {
		ids[index] = rowid.New()
	}
	items, err := qtx.CreateActivityItems(ctx, dbgen.CreateActivityItemsParams{
		Ids: ids, UserIds: recipients, Kind: kind, SpaceID: channel.SpaceID,
		ChannelID: channel.ID, MessageID: msg.ID, ActorID: msg.AuthorID,
	})
	if err != nil {
		return nil, fmt.Errorf("create %s activity items: %w", kind, err)
	}
	return items, nil
}

// publishActivity delivers a saved message's new items live, each to its
// recipient; push hears them from the same events. The caller has put
// the message's content under current names, and firstAttachment is the
// label of its first attachment, "" for none.
func (s *Service) publishActivity(items []dbgen.ActivityItem, msg messageRow, author *chatv1.MessageAuthor, firstAttachment string) {
	if len(items) == 0 {
		return
	}
	preview := text.Truncate(previewOf(msg.Kind, msg.Data, msg.Content, firstAttachment), previewLen)
	for _, item := range items {
		s.bus.Publish(events.UserTopic(item.UserID), events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_ActivityItemCreated{
				ActivityItemCreated: &realtimev1.ActivityItemCreated{
					Item:   toProtoActivityItem(item, &preview, msg.ThreadRootID, author, false),
					UserId: item.UserID,
				},
			},
		}))
	}
}

var errActivityNeedsReads = errors.New("reading activity needs reading messages and direct messages as well")

// activityRow is an activity item with what renders it: its message as
// it now reads (content nil once deleted), the recipient's effective mute
// for where it happened, and for a report the case's copy of the message.
// It has GetPendingActivityItem's columns, so push converts its row.
type activityRow struct {
	ActivityItem        dbgen.ActivityItem
	MessageContent      *string
	MessageKind         int16
	MessageData         []byte
	MessageThreadRootID *string
	MessageFirstFileID  string
	Muted               bool
	ReportText          *string
	ReportFirstFile     string
}

// renderActivity is activity rows as the client sees them: actors
// resolved, the preview from the message as it now reads.
func (s *Service) renderActivity(ctx context.Context, rows []activityRow) ([]*chatv1.ActivityItem, error) {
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
		if content, _ := activityExcerpt(row, files); content != nil && holdsTokens(row.MessageKind) {
			contents = append(contents, *content)
		}
	}
	names, err := s.mentionNames(ctx, contents...)
	if err != nil {
		return nil, err
	}
	for i, r := range rows {
		var preview *string
		if content, firstAttachment := activityExcerpt(r, files); content != nil {
			shown := names.preview(r.MessageKind, r.MessageData, *content, firstAttachment)
			preview = &shown
		}
		out[i] = toProtoActivityItem(r.ActivityItem, preview, r.MessageThreadRootID, actors[r.ActivityItem.ActorID], r.Muted)
	}
	return out, nil
}

// activityExcerpt is what an activity row's preview is made from: its
// message's text as it now reads (nil once deleted) and first
// attachment, or for a report the case's copy of both.
func activityExcerpt(row activityRow, files map[string]FileRecord) (content *string, firstAttachment string) {
	if row.ActivityItem.ReportID != nil {
		return row.ReportText, row.ReportFirstFile
	}
	return row.MessageContent, files[row.MessageFirstFileID].label()
}

// MarkActivityRead reads activity, all of it, a tab, a section, cards or
// items by id. Only the app reads: a token is refused.
func (s *Service) MarkActivityRead(ctx context.Context, req *connect.Request[chatv1.MarkActivityReadRequest]) (*connect.Response[chatv1.MarkActivityReadResponse], error) {
	if err := refuseToken(ctx, errReadingNeedsTheApp); err != nil {
		return nil, err
	}
	userID := authctx.UserID(ctx)
	// The newest item the client's list held: a read of everything, a tab,
	// a section or cards stops there, so what arrived after stays unread.
	var upToID *string
	if req.Msg.UpToItemId != "" {
		if !rowid.Is(req.Msg.UpToItemId) {
			return nil, apierr.Field(connect.CodeInvalidArgument, "up_to_item_id", errors.New("up_to_item_id is not an activity item id"))
		}
		upToID = &req.Msg.UpToItemId
	}
	// What a read by id or by card read, for the answer; a read of
	// everything, a tab or a section names none.
	var readIDs []string
	var moved conversationReads
	switch {
	case req.Msg.All:
		var err error
		if moved, err = s.markActivityTabRead(ctx, userID, req.Msg.Tab, req.Msg.Section, upToID); err != nil {
			return nil, err
		}
	default:
		if len(req.Msg.Ids) > 0 {
			read, err := s.q.MarkActivityRead(ctx, dbgen.MarkActivityReadParams{UserID: userID, Ids: req.Msg.Ids})
			if err != nil {
				return nil, fmt.Errorf("mark read: %w", err)
			}
			readIDs = read
		}
		if cards := activityCardsNamed(userID, req.Msg.CardKeys); cards != nil {
			cards.UpToID = upToID
			read, err := s.q.MarkActivityCardsRead(ctx, *cards)
			if err != nil {
				return nil, fmt.Errorf("mark cards read: %w", err)
			}
			readIDs = append(readIDs, read...)
		}
	}
	alerts, err := s.q.ActivityAlerts(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("activity alerts: %w", err)
	}
	s.publishConversationReads(userID, moved)
	// The person's other tabs and devices fetch Activity again; a call that
	// only asked what the badges show changed nothing for them.
	if req.Msg.All || len(req.Msg.Ids) > 0 || len(req.Msg.CardKeys) > 0 {
		s.bus.Publish(events.UserTopic(userID), events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_ActivityRead{
				ActivityRead: &realtimev1.ActivityRead{
					ForYouAlert: alerts.ForYou, ThreadsAlert: alerts.ThreadsAlert, ThreadsUnread: alerts.ThreadsUnread,
				},
			},
		}))
	}
	return connect.NewResponse(&chatv1.MarkActivityReadResponse{
		ForYouAlert: alerts.ForYou, ThreadsAlert: alerts.ThreadsAlert, ThreadsUnread: alerts.ThreadsUnread,
		ReadIds: readIDs,
	}), nil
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
	case activityKindReport:
		kind = chatv1.ActivityKind_ACTIVITY_KIND_REPORT
	case activityKindUserReport:
		kind = chatv1.ActivityKind_ACTIVITY_KIND_USER_REPORT
	}
	out := &chatv1.ActivityItem{
		Id: item.ID, Kind: kind, Actor: actor,
		CreatedAt: timestamppb.New(item.CreatedAt),
		Muted:     muted,
	}
	// A report has no channel: it points at no message. A person report
	// has no space either.
	if item.ChannelID != nil {
		out.ChannelId = *item.ChannelID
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

// mutedAmong is each recipient's effective mute for where a message is:
// their own channel row, their own space row, or their own row for its
// thread. threadRootID is nil outside a thread.
func mutedAmong(ctx context.Context, queries *dbgen.Queries, userIDs []string, channel dbgen.Channel, threadRootID *string) (map[string]bool, error) {
	mutedIDs, err := queries.MutedAmong(ctx, dbgen.MutedAmongParams{
		UserIds: userIDs, ChannelID: channel.ID, SpaceID: channel.SpaceID, ThreadRootID: threadRootID,
	})
	if err != nil {
		return nil, fmt.Errorf("muted among: %w", err)
	}
	muted := make(map[string]bool, len(mutedIDs))
	for _, id := range mutedIDs {
		muted[id] = true
	}
	return muted, nil
}
