package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"unicode/utf8"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"

	"github.com/getstoop/stoop/internal/authctx"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/db"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
	"github.com/getstoop/stoop/internal/text"
)

const maxChannelName = 32

var errChannelName = fmt.Errorf(
	"a channel name takes lowercase letters a-z, numbers, - and _, starts with a letter or number, and is at most %d characters",
	maxChannelName)

// validChannelName is the rule for a new name or a rename; see
// docs/architecture/messaging.md → Channel names.
func validChannelName(name string) bool {
	if name == "" || len(name) > maxChannelName {
		return false
	}
	for i := 0; i < len(name); i++ {
		c := name[i]
		switch {
		case c >= 'a' && c <= 'z', c >= '0' && c <= '9':
		case (c == '-' || c == '_') && i > 0:
		default:
			return false
		}
	}
	return true
}

// errChannelNameTaken answers a write refused by channels_space_name_uniq.
var errChannelNameTaken = apierr.Field(connect.CodeAlreadyExists, "name",
	errors.New("this space already has a channel with that name"))

func (s *Service) CreateChannel(ctx context.Context, req *connect.Request[chatv1.CreateChannelRequest]) (*connect.Response[chatv1.CreateChannelResponse], error) {
	if err := s.requirePermission(ctx, req.Msg.SpaceId, authctx.ChannelsManage); err != nil {
		return nil, err
	}
	name := req.Msg.Name
	if !validChannelName(name) {
		return nil, apierr.Field(connect.CodeInvalidArgument, "name", errChannelName)
	}
	kind := req.Msg.Kind
	if kind == chatv1.ChannelKind_CHANNEL_KIND_UNSPECIFIED {
		kind = chatv1.ChannelKind_CHANNEL_KIND_TEXT
	}

	if kind == chatv1.ChannelKind_CHANNEL_KIND_DM {
		return nil, connect.NewError(connect.CodeInvalidArgument,
			errors.New("direct messages are opened with OpenDirectMessage"))
	}
	// Everyone is the default, so naming it asks for nothing, of any kind.
	policy := postPolicyEveryone
	if req.Msg.PostPolicy != chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_UNSPECIFIED &&
		req.Msg.PostPolicy != chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_EVERYONE {
		var err error
		if policy, err = postPolicyFor(req.Msg.PostPolicy, kind, req.Msg.Private); err != nil {
			return nil, err
		}
	}
	if kind == chatv1.ChannelKind_CHANNEL_KIND_VOICE {
		if err := s.requireVoice(ctx, req.Msg.SpaceId); err != nil {
			return nil, err
		}
	}
	if req.Msg.Private {
		if err := s.requireCanStartPrivate(ctx, req.Msg.SpaceId); err != nil {
			return nil, err
		}
	}
	var channel dbgen.Channel
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		var err error
		channel, err = qtx.CreateChannel(ctx, dbgen.CreateChannelParams{
			ID: rowid.New(), SpaceID: req.Msg.SpaceId, Name: name, Kind: int16(kind), Private: req.Msg.Private,
			PostPolicy: policy,
		})
		if err != nil || !channel.Private {
			return err
		}
		// Whoever creates a private channel is its first member.
		creator := authctx.UserID(ctx)
		_, err = qtx.AddPrivateChannelMember(ctx, dbgen.AddPrivateChannelMemberParams{
			ChannelID: channel.ID, SpaceID: req.Msg.SpaceId, UserID: creator, AddedBy: &creator,
		})
		return err
	})
	if db.HasCode(err, db.UniqueViolation) {
		return nil, errChannelNameTaken
	}
	if err != nil {
		return nil, fmt.Errorf("create channel: %w", err)
	}

	s.publishChannel(ctx, channel, events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ChannelCreated{
			ChannelCreated: toProtoChannel(channel),
		},
	}))

	return connect.NewResponse(&chatv1.CreateChannelResponse{Channel: toProtoChannel(channel)}), nil
}

func (s *Service) ListChannels(ctx context.Context, req *connect.Request[chatv1.ListChannelsRequest]) (*connect.Response[chatv1.ListChannelsResponse], error) {
	if err := s.requireSpaceMember(ctx, req.Msg.SpaceId); err != nil {
		return nil, err
	}
	userID := authctx.UserID(ctx)
	rows, err := s.listChannels(ctx, req.Msg.SpaceId, userID)
	if err != nil {
		return nil, err
	}
	alerts, err := s.countAlerts(ctx, userID, &req.Msg.SpaceId)
	if err != nil {
		return nil, err
	}
	channels := make([]*chatv1.Channel, len(rows))
	for i, r := range rows {
		channels[i] = toProtoChannel(r.Channel)
		if r.LastReadMessageID != nil {
			channels[i].LastReadMessageId = *r.LastReadMessageID
		}
		channels[i].UnreadCount = int32(r.UnreadCount)
		channels[i].AlertCount = alerts.byChannel[r.Channel.ID]
		channels[i].Muted = r.Muted
	}
	return connect.NewResponse(&chatv1.ListChannelsResponse{Channels: channels}), nil
}

// VoiceChannelSpace implements realtime.ChannelLookup: the space of a
// voice channel and whether it is private, or "" for unknown and text
// channels, and for a voice channel while voice is off.
func (s *Service) VoiceChannelSpace(ctx context.Context, channelID string) (spaceID string, private bool, err error) {
	channel, err := s.q.GetChannel(ctx, channelID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("get channel: %w", err)
	}
	if !isVoice(channel) {
		return "", false, nil
	}
	if on, err := s.voiceOn(ctx, spaceOf(channel)); err != nil || !on {
		return "", false, err
	}
	return spaceOf(channel), channel.Private, nil
}

// IsVoiceChannel implements voice.ChannelDirectory. Unknown channels report
// false; callers check membership first, which already covers existence.
func (s *Service) IsVoiceChannel(ctx context.Context, channelID string) (bool, error) {
	spaceID, _, err := s.VoiceChannelSpace(ctx, channelID)
	return spaceID != "", err
}

func (s *Service) UpdateChannel(ctx context.Context, req *connect.Request[chatv1.UpdateChannelRequest]) (*connect.Response[chatv1.UpdateChannelResponse], error) {
	channel, err := s.spaceChannelToManage(ctx, req.Msg.ChannelId)
	if err != nil {
		return nil, err
	}
	// A name from before the rule stays until it is changed.
	renamed := req.Msg.Name != nil && *req.Msg.Name != channel.Name
	if renamed && !validChannelName(*req.Msg.Name) {
		return nil, apierr.Field(connect.CodeInvalidArgument, "name", errChannelName)
	}
	// An unchanged name is not written: the channel may have been renamed
	// since it was read, and only a claimed name goes in.
	name := req.Msg.Name
	if !renamed {
		name = nil
	}
	// An empty topic clears it; an absent one leaves it alone.
	var topic *string
	if req.Msg.Topic != nil {
		t := text.OneLine(*req.Msg.Topic)
		if utf8.RuneCountInString(t) > maxChannelTopic {
			return nil, apierr.Field(connect.CodeInvalidArgument, "topic",
				fmt.Errorf("topic must be %d characters or fewer", maxChannelTopic))
		}
		topic = &t
	}
	var policy *string
	if req.Msg.PostPolicy != nil {
		stored, err := postPolicyFor(*req.Msg.PostPolicy, chatv1.ChannelKind(channel.Kind), channel.Private)
		if err != nil {
			return nil, err
		}
		policy = &stored
	}
	// A bot's rows in an announcement channel need its credential's
	// grant; whether the change records any, and whether the channel is
	// one, are read under the lock.
	var botRefusal error
	if callerIsBot(ctx) {
		botRefusal = botAnnounceRefusal(ctx, channel)
	}
	row, recorded, err := s.updateChannel(ctx, channel.ID, authctx.UserID(ctx), name, topic, policy, botRefusal)
	if db.HasCode(err, db.UniqueViolation) {
		return nil, errChannelNameTaken
	}
	if err != nil {
		return nil, err
	}
	out := toProtoChannel(row)
	s.publishChannel(ctx, row, events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ChannelUpdated{ChannelUpdated: out},
	}))
	// In seq order: a client applies a live row only when it is the next.
	for _, id := range recorded {
		message, err := s.loadMessage(ctx, id, spaceOf(row))
		if err != nil {
			slog.Default().Warn("update channel: could not load its system message", "message_id", id, "err", err)
			continue
		}
		s.publishChannel(ctx, row, events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_MessageCreated{MessageCreated: message},
		}))
	}
	return connect.NewResponse(&chatv1.UpdateChannelResponse{Channel: out}), nil
}

// updateChannel writes the values given (nil leaves one alone) and
// records a system message for each that changed, in one transaction
// under the channel lock. It returns the channel and the ids of the rows
// recorded, in seq order. botRefusal, when set, is returned instead if
// the change records a row in a channel that is, or is being made, an
// announcement channel, as both stand under the lock.
func (s *Service) updateChannel(ctx context.Context, channelID, actorID string, name, topic, policy *string, botRefusal error) (dbgen.Channel, []string, error) {
	var (
		row      dbgen.Channel
		recorded []string
	)
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if _, err := qtx.LockChannel(ctx, channelID); err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
		before, err := qtx.GetChannel(ctx, channelID)
		if err != nil {
			return fmt.Errorf("read channel: %w", err)
		}
		var changes []systemEvent
		if name != nil && *name != before.Name {
			changes = append(changes, channelRenamed{OldName: before.Name, NewName: *name})
		}
		if topic != nil && *topic != before.Topic {
			changes = append(changes, topicChanged{Topic: *topic})
		}
		if policy != nil && *policy != before.PostPolicy {
			changes = append(changes, postPolicyChanged{PostPolicy: *policy})
		}
		announcement := before.PostPolicy == postPolicyAdmins || (policy != nil && *policy == postPolicyAdmins)
		if botRefusal != nil && len(changes) > 0 && announcement {
			return botRefusal
		}
		row, err = qtx.UpdateChannel(ctx, dbgen.UpdateChannelParams{
			ID: channelID, Name: name, Topic: topic, PostPolicy: policy,
		})
		if err != nil {
			return err
		}
		for _, event := range changes {
			message, err := recordEvent(ctx, qtx, row, actorID, event)
			if err != nil {
				return err
			}
			recorded = append(recorded, message.ID)
		}
		return nil
	})
	var refusal *connect.Error
	if err != nil && !db.HasCode(err, db.UniqueViolation) && !errors.As(err, &refusal) {
		err = fmt.Errorf("update channel: %w", err)
	}
	return row, recorded, err
}

func (s *Service) DeleteChannel(ctx context.Context, req *connect.Request[chatv1.DeleteChannelRequest]) (*connect.Response[chatv1.DeleteChannelResponse], error) {
	channel, err := s.spaceChannelToManage(ctx, req.Msg.ChannelId)
	if err != nil {
		return nil, err
	}
	withVoice, err := s.voiceOn(ctx, spaceOf(channel))
	if err != nil {
		return nil, err
	}
	listed, err := s.q.CountPublicChannelsInSpace(ctx, dbgen.CountPublicChannelsInSpaceParams{
		SpaceID: spaceOf(channel), WithVoice: withVoice,
	})
	if err != nil {
		return nil, fmt.Errorf("count channels: %w", err)
	}
	if !channel.Private && listed <= 1 {
		return nil, connect.NewError(connect.CodeFailedPrecondition,
			errors.New("a space needs at least one channel"))
	}
	// Clearing the landing channel and deleting it belong in one
	// transaction. Reading the space first and comparing afterwards would
	// leave a window in which another admin moves the default: we would
	// either miss a clear that happened or announce one that did not. The
	// conditional UPDATE decides and reports in a single statement, and
	// holds the space's row lock until the delete commits.
	var people []string
	var cleared dbgen.Space
	var wasDefault bool
	var reports reportsChange
	var cards []clearedCard
	deleteIt := func(qtx *dbgen.Queries, eventChannels []string, retry bool) error {
		// Who to tell is read before the delete takes a private channel's
		// people list with it, and under the channel's lock, so someone
		// added at the same moment is either on the list or refused. A
		// voice room's events lose it under the same locks.
		var err error
		if cards, err = lockChannelForDelete(ctx, qtx, channel, eventChannels, retry); err != nil {
			return err
		}
		if people, err = peopleWith(ctx, qtx, channel); err != nil {
			return fmt.Errorf("list channel people: %w", err)
		}
		cleared, err = qtx.ClearSpaceDefaultChannel(ctx, dbgen.ClearSpaceDefaultChannelParams{
			ID: spaceOf(channel), ChannelID: channel.ID,
		})
		wasDefault = err == nil
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("clear default channel: %w", err)
		}
		// The delete takes the channel's reports with it; the moderators
		// are told when open ones went, so their count is asked again.
		authors, err := qtx.ListOpenReportAuthorsInChannel(ctx, channel.ID)
		if err != nil {
			return fmt.Errorf("list open reports: %w", err)
		}
		reports = changeToCases(authors)
		if err := qtx.DeleteChannel(ctx, channel.ID); err != nil {
			return fmt.Errorf("delete channel: %w", err)
		}
		return nil
	}
	for attempt := 1; ; attempt++ {
		// The channels whose events name this room are read first, so the
		// transaction can take their rows in order (lockChannelForDelete).
		var eventChannels []string
		if isVoice(channel) {
			if eventChannels, err = s.q.ListEventChannelsUsingRoom(ctx, channel.ID); err != nil {
				return nil, fmt.Errorf("list events' channels: %w", err)
			}
		}
		err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
			return deleteIt(qtx, eventChannels, attempt < roomDeleteAttempts)
		})
		if !errors.Is(err, errRoomEventsMoved) {
			break
		}
	}
	if err != nil {
		return nil, err
	}

	s.publishTo(channel, people, events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ChannelDeleted{
			ChannelDeleted: &realtimev1.ChannelDeleted{SpaceId: spaceOf(channel), ChannelId: channel.ID},
		},
	}))
	s.publishClearedCards(ctx, spaceOf(channel), cards)
	if isVoice(channel) {
		s.closeVoiceRooms(ctx, channel.ID)
	}
	// Only when this delete is what cleared it, and carrying the row that
	// was actually written: members whose settings page is open would
	// otherwise go on being offered a channel that is gone.
	if wasDefault {
		s.bus.Publish(events.SpaceTopic(cleared.ID), events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_SpaceUpdated{
				SpaceUpdated: &realtimev1.SpaceUpdated{Space: toProtoSpace(cleared, actor{}, authctx.Credential{})},
			},
		}))
	}
	if reports.changed {
		s.publishReportsChanged(ctx, spaceOf(channel), reports.soleAuthor)
	}
	return connect.NewResponse(&chatv1.DeleteChannelResponse{}), nil
}

// reorderedIDs is a space's channels in the order a request asks for.
// The request names every channel the caller can see, once each, and may
// name the private channels they are not in. One it leaves out keeps its
// place in the list, so an admin who can't see a private channel still
// orders the rest around it.
func reorderedIDs(rows []dbgen.ListAllChannelsBySpaceRow, requested []string) ([]string, error) {
	errList := connect.NewError(connect.CodeInvalidArgument,
		errors.New("channel_ids must list every channel in the space exactly once"))
	known := make(map[string]bool, len(rows))
	for _, row := range rows {
		known[row.Channel.ID] = true
	}
	named := make(map[string]bool, len(requested))
	for _, id := range requested {
		if !known[id] || named[id] {
			return nil, errList
		}
		named[id] = true
	}
	order := make([]string, len(rows))
	next := 0
	for index, row := range rows {
		if !named[row.Channel.ID] {
			// Only a private channel the caller is not in may be left out.
			if row.Joined {
				return nil, errList
			}
			order[index] = row.Channel.ID
			continue
		}
		order[index] = requested[next]
		next++
	}
	return order, nil
}

func (s *Service) ReorderChannels(ctx context.Context, req *connect.Request[chatv1.ReorderChannelsRequest]) (*connect.Response[chatv1.ReorderChannelsResponse], error) {
	if err := s.requirePermission(ctx, req.Msg.SpaceId, authctx.ChannelsManage); err != nil {
		return nil, err
	}
	rows, err := s.allChannels(ctx, req.Msg.SpaceId, authctx.UserID(ctx))
	if err != nil {
		return nil, err
	}
	order, err := reorderedIDs(rows, req.Msg.ChannelIds)
	if err != nil {
		return nil, err
	}
	// Each update holds its channel's row, so they go in id order, the
	// order every transaction holding several channel rows takes them in
	// (seq.go); in position order a reorder could deadlock with someone
	// leaving the space.
	positions := make(map[string]int32, len(order))
	for index, id := range order {
		positions[id] = int32(index)
	}
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		for _, id := range slices.Sorted(maps.Keys(positions)) {
			if err := qtx.SetChannelPosition(ctx, dbgen.SetChannelPositionParams{
				ID: id, SpaceID: req.Msg.SpaceId, Position: positions[id],
			}); err != nil {
				return fmt.Errorf("set position: %w", err)
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	rows, err = s.allChannels(ctx, req.Msg.SpaceId, authctx.UserID(ctx))
	if err != nil {
		return nil, err
	}
	channels := make([]*chatv1.Channel, len(rows))
	var public []*chatv1.Channel
	for i, r := range rows {
		channels[i] = toProtoChannel(r.Channel)
		if r.Channel.Private {
			// A private channel's new position goes to its people only.
			s.publishChannel(ctx, r.Channel, events.Stamp(&realtimev1.ServerEvent{
				Payload: &realtimev1.ServerEvent_ChannelUpdated{ChannelUpdated: channels[i]},
			}))
			continue
		}
		public = append(public, channels[i])
	}
	// Broadcast without per-caller read markers; clients keep their own.
	s.bus.Publish(events.SpaceTopic(req.Msg.SpaceId), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ChannelsReordered{
			ChannelsReordered: &realtimev1.ChannelsReordered{SpaceId: req.Msg.SpaceId, Channels: public},
		},
	}))
	return connect.NewResponse(&chatv1.ReorderChannelsResponse{Channels: channels}), nil
}

// MarkChannelRead moves the caller's read marker to the channel's newest
// message (or to message_id). Their other connections hear about it on
// the personal topic so every device clears the unread state. Only the
// app reads: a token is refused.
func (s *Service) MarkChannelRead(ctx context.Context, req *connect.Request[chatv1.MarkChannelReadRequest]) (*connect.Response[chatv1.MarkChannelReadResponse], error) {
	if err := refuseToken(ctx, errReadingNeedsTheApp); err != nil {
		return nil, err
	}
	channel, err := s.accessChannel(ctx, req.Msg.ChannelId)
	if err != nil {
		return nil, err
	}
	target := req.Msg.MessageId
	if target == "" && channel.LastMessageID != nil {
		target = *channel.LastMessageID
	}
	if target == "" {
		return connect.NewResponse(&chatv1.MarkChannelReadResponse{}), nil // nothing to read yet
	}
	userID := authctx.UserID(ctx)
	var marker channelRead
	if err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		// The channel row first, as a send and a thread's deletion take it
		// (seq.go): both write this marker or its activity too, and in
		// another order they could deadlock with this.
		if _, err := qtx.ShareChannel(ctx, channel.ID); err != nil {
			return fmt.Errorf("share channel: %w", err)
		}
		marker, err = markChannelRead(ctx, qtx, userID, channel, target)
		return err
	}); err != nil {
		return nil, err
	}
	s.publishChannelRead(userID, channel, marker)
	return connect.NewResponse(&chatv1.MarkChannelReadResponse{LastReadMessageId: marker.marker}), nil
}

// errReadingNeedsTheApp is the refusal of a token asking to read: to move
// a read marker or mark activity read.
const errReadingNeedsTheApp = "marking read needs the app, not a token"

// markChannelRead moves a person's channel read marker forward to
// messageID and marks read their activity about what it has passed, so a
// mention far down the feed clears as soon as its message is read. It
// clears against the stored marker, not messageID, which may be behind it,
// and returns that marker, with the thread markers it moved in a direct
// message (readBehindChannelMarker). Only a session reads (messaging.md →
// Reads and unreads): for a token, as when a token posts, nothing moves
// and it returns an empty channelRead.
func markChannelRead(ctx context.Context, qtx *dbgen.Queries, userID string, channel dbgen.Channel, messageID string) (channelRead, error) {
	if !fromSession(ctx) {
		return channelRead{}, nil
	}
	row, err := qtx.UpsertChannelRead(ctx, dbgen.UpsertChannelReadParams{
		UserID: userID, ChannelID: channel.ID, LastReadMessageID: messageID,
	})
	if err != nil {
		return channelRead{}, fmt.Errorf("mark read: %w", err)
	}
	threads, _, err := readBehindChannelMarker(ctx, qtx, userID, channel.ID, isDM(channel), row.PreviousMessageID, row.LastReadMessageID)
	if err != nil {
		return channelRead{}, err
	}
	markers := make([]threadMarker, len(threads))
	for index, thread := range threads {
		markers[index] = threadMarker{rootID: thread.RootMessageID, marker: thread.LastReadMessageID}
	}
	// Counted once the marker and the threads it carried have moved.
	reads, err := threadReadsAfter(ctx, qtx, userID, markers)
	if err != nil {
		return channelRead{}, err
	}
	return channelRead{marker: row.LastReadMessageID, threads: reads}, nil
}

// channelRead is where a channel marker move left the marker ("" when
// nothing moved, for a token) and the thread markers it moved with it,
// each with the reader's half of its thread after the move.
type channelRead struct {
	marker  string
	threads []threadRead
}

// readBehindChannelMarker is what every move of a channel marker does
// after it, from since to until, in the move's transaction: in a direct
// message it moves each thread's marker across the replies the timeline
// showed (AdvanceShownThreadReads) and reads what those passed, and then
// it reads the activity the channel's marker passed
// (MarkChannelActivityRead). It returns the thread markers it moved and
// every item it read.
//
// The lock order, which every read keeps: the channel's row (shared, or
// held against writers by a send and Mark all read), then channel_reads,
// then thread_reads, then activity_items. MarkThreadRead takes
// thread_reads and then the items too (markThreadRead), so a channel's
// read and a thread's read of the same person, which share the channel
// row and so run at once, cannot each hold what the other waits for.
// Mark all read reads its tab's items before the markers, but it holds
// each conversation's row against those reads while it does.
func readBehindChannelMarker(ctx context.Context, qtx *dbgen.Queries, userID, channelID string, conversation bool, since, until string) ([]dbgen.AdvanceShownThreadReadsRow, []string, error) {
	var threads []dbgen.AdvanceShownThreadReadsRow
	var read []string
	if conversation && since < until {
		var err error
		if threads, err = qtx.AdvanceShownThreadReads(ctx, dbgen.AdvanceShownThreadReadsParams{
			UserID: userID, ChannelID: channelID, Since: since, Until: until,
		}); err != nil {
			return nil, nil, fmt.Errorf("advance shown thread reads: %w", err)
		}
		for _, thread := range threads {
			inThread, err := qtx.MarkThreadActivityRead(ctx, dbgen.MarkThreadActivityReadParams{
				UserID: userID, ChannelID: channelID, RootID: thread.RootMessageID,
			})
			if err != nil {
				return nil, nil, fmt.Errorf("mark thread activity read: %w", err)
			}
			read = append(read, inThread...)
		}
	}
	passed, err := qtx.MarkChannelActivityRead(ctx, dbgen.MarkChannelActivityReadParams{
		UserID: userID, ChannelID: channelID,
	})
	if err != nil {
		return nil, nil, fmt.Errorf("mark channel activity read: %w", err)
	}
	return threads, append(read, passed...), nil
}

// publishChannelRead tells the person's tabs and devices that their
// marker in a channel moved, when it did, and then each thread marker
// that moved with it. A post publishes it before its message, so a
// device hears the marker first and shows its own post read.
func (s *Service) publishChannelRead(userID string, channel dbgen.Channel, read channelRead) {
	if read.marker == "" {
		return
	}
	defer func() {
		for _, thread := range read.threads {
			s.publishThreadRead(userID, spaceOf(channel), channel.ID, thread)
		}
	}()
	s.bus.Publish(events.UserTopic(userID), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ChannelRead{
			ChannelRead: &realtimev1.ChannelRead{
				SpaceId: spaceOf(channel), ChannelId: channel.ID, LastReadMessageId: read.marker,
			},
		},
	}))
}

// spaceChannelToManage loads a channel the caller may manage. Direct
// messages have no manager: they are never renamed, moved or deleted.
func (s *Service) spaceChannelToManage(ctx context.Context, channelID string) (dbgen.Channel, error) {
	channel, err := s.q.GetChannel(ctx, channelID)
	if err != nil {
		return dbgen.Channel{}, apierr.NotFoundOr(err, "channel")
	}
	if isDM(channel) {
		return dbgen.Channel{}, connect.NewError(connect.CodeInvalidArgument,
			errors.New("direct messages can't be managed"))
	}
	if err := s.requireManageChannel(ctx, channel); err != nil {
		return dbgen.Channel{}, err
	}
	return channel, nil
}

// A topic gets the width of a channel header, where a space description
// gets a 244 px sidebar row.
const maxChannelTopic = 250

// The channels.post_policy values; the column's check constraint holds
// the same two.
const (
	postPolicyEveryone = "everyone"
	postPolicyAdmins   = "admins"
)

var postPolicies = map[chatv1.ChannelPostPolicy]string{
	chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_EVERYONE: postPolicyEveryone,
	chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_ADMINS:   postPolicyAdmins,
}

// postPolicyFor is the stored value of a post policy a request names, or
// the refusal when a channel of that kind and privacy can't take it.
func postPolicyFor(requested chatv1.ChannelPostPolicy, kind chatv1.ChannelKind, private bool) (string, error) {
	policy, ok := postPolicies[requested]
	if !ok {
		return "", apierr.Field(connect.CodeInvalidArgument, "post_policy", errors.New("unknown post policy"))
	}
	if kind != chatv1.ChannelKind_CHANNEL_KIND_TEXT {
		return "", apierr.Field(connect.CodeInvalidArgument, "post_policy",
			errors.New("only a text channel can be an announcement channel"))
	}
	// A private channel shows a lock where the megaphone would go, and
	// is a few people talking, not a place to tell the space something.
	if private && policy == postPolicyAdmins {
		return "", apierr.Field(connect.CodeFailedPrecondition, "post_policy",
			errors.New("a private channel can't be an announcement channel"))
	}
	return policy, nil
}

func toProtoChannel(c dbgen.Channel) *chatv1.Channel {
	out := &chatv1.Channel{
		Id: c.ID, SpaceId: spaceOf(c), Name: c.Name,
		Kind: chatv1.ChannelKind(c.Kind), Position: c.Position,
		CreatedAt: timestamppb.New(c.CreatedAt), Topic: c.Topic,
		PostPolicy: chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_EVERYONE,
		Private:    c.Private,
	}
	if c.PostPolicy == postPolicyAdmins {
		out.PostPolicy = chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_ADMINS
	}
	if c.LastMessageID != nil {
		out.LastMessageId = *c.LastMessageID
	}
	return out
}
