package chat

import (
	"context"
	"fmt"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// conversationReads is the read markers Mark all read moved in direct
// messages, for the person's other tabs and devices.
type conversationReads struct {
	channels []dbgen.AdvanceConversationReadsRow
	// Each moved thread marker with the reader's half after it.
	threads []conversationThreadRead
}

// conversationThreadRead is a thread read Mark all read made in a direct
// message.
type conversationThreadRead struct {
	channelID string
	read      threadRead
}

// markActivityTabRead is Mark all read: every unread item when tab is
// unspecified, else one tab's, or one For you section's. When what it
// reads takes in the direct messages (everything, For you, or its Direct
// messages section) it also reads those conversations, so the Messages
// badge and the app icon clear with Activity's dot
// (docs/architecture/messaging.md → Mark all read).
//
// A conversation's marker moves to the newest message its timeline shows
// among those whose items this request read, and each thread's marker
// there to the newest such reply: never to a message that arrived after,
// and never back. Only conversations with an unread item Activity lists
// move; a muted one, or a muted thread, stays as it is. MarkActivityRead
// is the app's alone, as every read is.
//
// With upToID it reads only the items at or before it, the newest the
// client's list held; the markers follow, since they move only to
// messages whose items it read.
func (s *Service) markActivityTabRead(ctx context.Context, userID string, tab chatv1.ActivityTab, section chatv1.ActivitySection, upToID *string) (conversationReads, error) {
	read := func(qtx *dbgen.Queries) ([]string, error) {
		if tab == chatv1.ActivityTab_ACTIVITY_TAB_UNSPECIFIED {
			messageIDs, err := qtx.MarkAllActivityRead(ctx, dbgen.MarkAllActivityReadParams{UserID: userID, UpToID: upToID})
			if err != nil {
				return nil, fmt.Errorf("mark all read: %w", err)
			}
			return messageIDs, nil
		}
		params := dbgen.MarkActivityTabReadParams{UserID: userID, Threads: tab == chatv1.ActivityTab_ACTIVITY_TAB_THREADS, UpToID: upToID}
		// A section is a part of For you.
		if !params.Threads && section != chatv1.ActivitySection_ACTIVITY_SECTION_UNSPECIFIED {
			directMessages := section == chatv1.ActivitySection_ACTIVITY_SECTION_DIRECT_MESSAGES
			params.DirectMessages = &directMessages
		}
		messageIDs, err := qtx.MarkActivityTabRead(ctx, params)
		if err != nil {
			return nil, fmt.Errorf("mark tab read: %w", err)
		}
		return messageIDs, nil
	}
	readsConversations := tab == chatv1.ActivityTab_ACTIVITY_TAB_UNSPECIFIED ||
		(tab == chatv1.ActivityTab_ACTIVITY_TAB_FOR_YOU && section != chatv1.ActivitySection_ACTIVITY_SECTION_MENTIONS)
	if !readsConversations {
		_, err := read(s.q)
		return conversationReads{}, err
	}
	var moved conversationReads
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		channelIDs, err := qtx.ListActivityConversations(ctx, userID)
		if err != nil {
			return fmt.Errorf("list activity conversations: %w", err)
		}
		// The channel rows first, in id order (seq.go), held against
		// every writer and reader there: a send to one of them waits for
		// this transaction, so nothing arrives between the items read and
		// the markers moved, and so does a MarkChannelRead, which writes
		// the same marker and items in the other order and would
		// otherwise deadlock with this.
		for _, channelID := range channelIDs {
			if _, err := qtx.LockChannelNoKey(ctx, channelID); err != nil {
				return fmt.Errorf("lock channel: %w", err)
			}
		}
		messageIDs, err := read(qtx)
		if err != nil || len(channelIDs) == 0 || len(messageIDs) == 0 {
			return err
		}
		if moved.channels, err = qtx.AdvanceConversationReads(ctx, dbgen.AdvanceConversationReadsParams{
			UserID: userID, MessageIds: messageIDs, ChannelIds: channelIDs,
		}); err != nil {
			return fmt.Errorf("advance conversation reads: %w", err)
		}
		threads, err := qtx.AdvanceConversationThreadReads(ctx, dbgen.AdvanceConversationThreadReadsParams{
			UserID: userID, MessageIds: messageIDs, ChannelIds: channelIDs,
		})
		if err != nil {
			return fmt.Errorf("advance conversation thread reads: %w", err)
		}
		if len(threads) == 0 {
			return nil
		}
		reads := make([]threadRead, len(threads))
		for index, row := range threads {
			reads[index] = threadRead{rootID: row.RootMessageID, marker: row.LastReadMessageID}
		}
		if err := threadReadsAfter(ctx, qtx, userID, reads); err != nil {
			return err
		}
		moved.threads = make([]conversationThreadRead, len(threads))
		for index, row := range threads {
			moved.threads[index] = conversationThreadRead{channelID: row.ChannelID, read: reads[index]}
		}
		return nil
	})
	return moved, err
}

// publishConversationReads tells the person's other tabs and devices
// about each marker Mark all read moved, as MarkChannelRead and
// MarkThreadRead do.
func (s *Service) publishConversationReads(userID string, moved conversationReads) {
	for _, row := range moved.channels {
		s.bus.Publish(events.UserTopic(userID), events.Stamp(&realtimev1.ServerEvent{
			Payload: &realtimev1.ServerEvent_ChannelRead{
				ChannelRead: &realtimev1.ChannelRead{ChannelId: row.ChannelID, LastReadMessageId: row.LastReadMessageID},
			},
		}))
	}
	// Conversations have no space.
	for _, thread := range moved.threads {
		s.publishThreadRead(userID, "", thread.channelID, thread.read)
	}
}
