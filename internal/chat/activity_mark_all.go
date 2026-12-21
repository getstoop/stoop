package chat

import (
	"context"
	"fmt"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/dbgen"
)

// conversationReads is the read markers Mark all read moved in direct
// messages, each conversation's with the thread markers that moved with
// it, for the person's other tabs and devices.
type conversationReads []conversationRead

type conversationRead struct {
	channelID string
	read      channelRead
}

// markActivityTabRead is Mark all read: every unread item when tab is
// unspecified, else one tab's, or one For you section's. When what it
// reads takes in the direct messages (everything, For you, or its Direct
// messages section) it also reads those conversations, so the Messages
// badge and the app icon clear with Activity's dot
// (docs/architecture/messaging.md → Mark all read).
//
// A conversation's marker moves to the newest message its timeline shows
// among those whose items this request read: never to a message that
// arrived after, and never back. A thread in a conversation is on
// Threads, as one in a space is: its marker moves only across replies
// the conversation's move passed in the timeline, as every move of a
// conversation's marker moves it (readBehindChannelMarker). Only conversations with an
// unread item Activity lists move; a muted one, or a reply in a muted
// thread, stays as it is. MarkActivityRead is the app's alone, as every
// read is.
//
// With upToID it reads only the items at or before it, the newest the
// client's list held; the markers follow, since they move only to
// messages whose items it read.
//
// A moved marker reads what it passed as every channel marker move does
// (readBehindChannelMarker), in the same transaction: an item on a
// thread's card about a reply also sent to the conversation is in the
// timeline the marker passed, so it is read too, though the tab left it.
// Those items' ids come back, for the answer.
func (s *Service) markActivityTabRead(ctx context.Context, userID string, tab chatv1.ActivityTab, section chatv1.ActivitySection, upToID *string) (conversationReads, []string, error) {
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
		return nil, nil, err
	}
	var moved conversationReads
	var passed []string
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
		rows, err := qtx.AdvanceConversationReads(ctx, dbgen.AdvanceConversationReadsParams{
			UserID: userID, MessageIds: messageIDs, ChannelIds: channelIDs,
		})
		if err != nil {
			return fmt.Errorf("advance conversation reads: %w", err)
		}
		for _, row := range rows {
			threads, read, err := readBehindChannelMarker(ctx, qtx, userID, row.ChannelID, true, row.PreviousMessageID, row.LastReadMessageID)
			if err != nil {
				return err
			}
			moved = append(moved, conversationRead{
				channelID: row.ChannelID, read: channelRead{marker: row.LastReadMessageID, threads: threads},
			})
			passed = append(passed, read...)
		}
		return nil
	})
	return moved, passed, err
}

// publishConversationReads tells the person's other tabs and devices
// about each marker Mark all read moved, as MarkChannelRead does.
func (s *Service) publishConversationReads(userID string, moved conversationReads) {
	for _, conversation := range moved {
		// A conversation has no space, and publishChannelRead needs only
		// the channel's id and space.
		s.publishChannelRead(userID, dbgen.Channel{ID: conversation.channelID}, conversation.read)
	}
}
