package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"

	"connectrpc.com/connect"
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
	// A reply in a thread, for the people in it (messaging.md → Threads).
	activityKindThreadReply = "thread_reply"
	// A report of a message, for the space's moderators (report_activity.go).
	activityKindReport = "report"
	// A report of a person, for the server's admins (user_report_activity.go).
	activityKindUserReport = "user_report"
	previewLen             = 140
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
// about a new reply, unless an earlier step already told them, as a
// thread_reply item each. It returns who it told.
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
	about.kind = activityKindThreadReply
	return recipients, s.notify(ctx, recipients, about)
}

// alert is one kind of activity item about a message, for its recipients.
type alert struct {
	kind            string
	msg             messageRow
	spaceID         *string
	author          *chatv1.MessageAuthor
	firstAttachment string
}

// preview is the alert's excerpt of its message, whose content the
// caller has already put under current names.
func (about alert) preview() *string {
	preview := text.Truncate(previewOf(about.msg.Kind, about.msg.Data, about.msg.Content, about.firstAttachment), previewLen)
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
// the person who set it is told with the rest. See messaging.md → One
// item per message.
func (s *Service) recordDM(ctx context.Context, about alert, participants []string, told map[string]bool) error {
	var recipients []string
	for _, id := range participants {
		if !told[id] {
			recipients = append(recipients, id)
		}
	}
	about.kind, about.spaceID = activityKindDM, nil
	return s.notify(ctx, recipients, about)
}

// notify writes the alert's activity item for each recipient, one per
// message, and delivers it live. It leaves out anyone who blocked the
// author, anyone who can no longer read the channel (a quoted message's
// author who left), and anyone who muted the channel, its space or the
// message's thread: a muted place is not in Activity at all, and its
// items, never read, would never be swept. Its query count does not grow
// with the recipients.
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
	muted, err := s.mutedAmong(ctx, recipients, about.msg.ChannelID, about.spaceID, about.msg.ThreadRootID)
	if err != nil {
		return err
	}
	recipients = slices.DeleteFunc(recipients, func(id string) bool { return muted[id] })
	if len(recipients) == 0 {
		return nil
	}
	items, err := s.writeActivityItems(ctx, recipients, about)
	if err != nil {
		return err
	}
	for _, item := range items {
		s.bus.Publish(events.UserTopic(item.UserID), events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_ActivityItemCreated{
				ActivityItemCreated: &realtimev1.ActivityItemCreated{
					Item:   toProtoActivityItem(item, about.preview(), about.msg.ThreadRootID, about.author, false),
					UserId: item.UserID,
				},
			},
		}))
	}
	return nil
}

// writeActivityItems writes the alert's item for each recipient.
func (s *Service) writeActivityItems(ctx context.Context, recipients []string, about alert) ([]dbgen.ActivityItem, error) {
	ids := make([]string, len(recipients))
	for index := range recipients {
		ids[index] = rowid.New()
	}
	items, err := s.q.CreateActivityItems(ctx, dbgen.CreateActivityItemsParams{
		Ids: ids, UserIds: recipients, Kind: about.kind, SpaceID: about.spaceID,
		ChannelID: about.msg.ChannelID, MessageID: about.msg.ID, ActorID: about.msg.AuthorID,
	})
	if err != nil {
		return nil, fmt.Errorf("create %s activity items: %w", about.kind, err)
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
	readsReports, serverAdmin := reportReader(ctx)
	readsUserReports := userReportReader(ctx)
	rows, err := s.q.ListActivity(ctx, dbgen.ListActivityParams{
		UserID: userID, BeforeID: before, Limit: limit, ReadsReports: readsReports, ServerAdmin: serverAdmin,
		ReadsUserReports: readsUserReports,
	})
	if err != nil {
		return nil, fmt.Errorf("list activity: %w", err)
	}
	out, err := s.renderActivity(ctx, rows)
	if err != nil {
		return nil, err
	}
	unread, err := s.q.CountUnreadActivity(ctx, dbgen.CountUnreadActivityParams{
		UserID: userID, ReadsReports: readsReports, ServerAdmin: serverAdmin, ReadsUserReports: readsUserReports,
	})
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

// activityExcerpt is what a feed row's preview is made from: its
// message's text as it now reads (nil once deleted) and first
// attachment, or for a report the case's copy of both.
func activityExcerpt(row dbgen.ListActivityRow, files map[string]FileRecord) (content *string, firstAttachment string) {
	if row.ActivityItem.ReportID != nil {
		return row.ReportText, row.ReportFirstFile
	}
	return row.MessageContent, files[row.MessageFirstFileID].label()
}

func (s *Service) MarkActivityRead(ctx context.Context, req *connect.Request[chatv1.MarkActivityReadRequest]) (*connect.Response[chatv1.MarkActivityReadResponse], error) {
	userID := authctx.UserID(ctx)
	// What a read by id or by card read, for the answer; a read of
	// everything, a tab or a section names none.
	var readIDs []string
	switch {
	case req.Msg.All && req.Msg.Tab != chatv1.ActivityTab_ACTIVITY_TAB_UNSPECIFIED:
		params := dbgen.MarkActivityTabReadParams{UserID: userID, Threads: req.Msg.Tab == chatv1.ActivityTab_ACTIVITY_TAB_THREADS}
		// A section is a part of For you.
		if section := req.Msg.Section; !params.Threads && section != chatv1.ActivitySection_ACTIVITY_SECTION_UNSPECIFIED {
			directMessages := section == chatv1.ActivitySection_ACTIVITY_SECTION_DIRECT_MESSAGES
			params.DirectMessages = &directMessages
		}
		if err := s.q.MarkActivityTabRead(ctx, params); err != nil {
			return nil, fmt.Errorf("mark tab read: %w", err)
		}
	case req.Msg.All:
		if err := s.q.MarkAllActivityRead(ctx, userID); err != nil {
			return nil, fmt.Errorf("mark all read: %w", err)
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
			read, err := s.q.MarkActivityCardsRead(ctx, *cards)
			if err != nil {
				return nil, fmt.Errorf("mark cards read: %w", err)
			}
			readIDs = append(readIDs, read...)
		}
	}
	readsReports, serverAdmin := reportReader(ctx)
	unread, err := s.q.CountUnreadActivity(ctx, dbgen.CountUnreadActivityParams{
		UserID: userID, ReadsReports: readsReports, ServerAdmin: serverAdmin, ReadsUserReports: userReportReader(ctx),
	})
	if err != nil {
		return nil, fmt.Errorf("count unread: %w", err)
	}
	alerts, err := s.q.ActivityAlerts(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("activity alerts: %w", err)
	}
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
		UnreadCount: int32(unread),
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
// thread. spaceID is nil for a direct message, threadRootID outside a
// thread.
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
