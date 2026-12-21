package chat

import (
	"context"
	"fmt"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/dbgen"
)

// markerMoves is the read markers a read in Activity moved in direct
// messages, for the person's other tabs and devices: each
// conversation's, with the thread markers that moved with it, and the
// thread markers a read of threads moved on their own.
type markerMoves struct {
	conversations []conversationRead
	threads       []threadMove
}

type conversationRead struct {
	channelID string
	marker    string
}

// threadMove is a thread's marker a read in Activity moved in a
// conversation, before (marker) and after threadMovesAfter counts it
// (read).
type threadMove struct {
	channelID string
	marker    threadMarker
	read      threadRead
}

// threadMovesAfter counts every thread marker a read in Activity moved,
// in one threadReadsAfter, once the request has moved them all.
func threadMovesAfter(ctx context.Context, qtx *dbgen.Queries, userID string, moves []threadMove) ([]threadMove, error) {
	markers := make([]threadMarker, len(moves))
	for index, move := range moves {
		markers[index] = move.marker
	}
	reads, err := threadReadsAfter(ctx, qtx, userID, markers)
	if err != nil {
		return nil, err
	}
	for index := range moves {
		moves[index].read = reads[index]
	}
	return moves, nil
}

// markActivityTabRead is Mark all read: every unread item when tab is
// unspecified, else one tab's, or one For you section's. In a direct
// message the read markers follow what it read, since a conversation's
// marker is only where it opens and where its New line sits
// (docs/architecture/messaging.md → Mark all read): reading everything,
// For you, or its Direct messages section moves the conversations'
// markers, and reading Threads moves their threads' markers. A space's
// markers never move here.
//
// A conversation's marker moves to the newest message its timeline shows
// among those whose items this request read: never to a message that
// arrived after, and never back. Its threads' markers are left to
// Threads, except across replies the conversation's move passed in the
// timeline, as every move of a conversation's marker moves them
// (readBehindChannelMarker). A thread's marker on Threads moves to the
// newest of its replies whose item this request read, and on across the
// replies the timeline already showed, as markThreadRead moves it. Only conversations with an unread item Activity lists
// move; a muted one, or a muted thread, stays as it is. MarkActivityRead
// is the app's alone, as every read is.
//
// With upToID it reads only the items at or before it, the newest the
// client's list held; the markers follow, since they move only to
// messages whose items it read.
//
// A moved marker reads what it passed as every marker move does
// (readBehindChannelMarker, markThreadRead), in the same transaction: an
// item on a thread's card about a reply also sent to the conversation is
// in the timeline the marker passed, so it is read too, though the tab
// left it. Those items' ids come back, for the answer.
func (s *Service) markActivityTabRead(ctx context.Context, userID string, tab chatv1.ActivityTab, section chatv1.ActivitySection, upToID *string) (markerMoves, []string, error) {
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
	readsThreads := tab == chatv1.ActivityTab_ACTIVITY_TAB_THREADS
	if !readsConversations && !readsThreads {
		_, err := read(s.q)
		return markerMoves{}, nil, err
	}
	var moved markerMoves
	var passed []string
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		// Every thread marker the request moves, counted once at the end.
		var pending []threadMove
		channelIDs, err := qtx.ListActivityConversations(ctx, userID)
		if err != nil {
			return fmt.Errorf("list activity conversations: %w", err)
		}
		if err := lockConversations(ctx, qtx, channelIDs); err != nil {
			return err
		}
		messageIDs, err := read(qtx)
		if err != nil || len(channelIDs) == 0 || len(messageIDs) == 0 {
			return err
		}
		if readsConversations {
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
				moved.conversations = append(moved.conversations, conversationRead{channelID: row.ChannelID, marker: row.LastReadMessageID})
				for _, thread := range threads {
					pending = append(pending, threadMove{channelID: row.ChannelID, marker: threadMarker{rootID: thread.RootMessageID, marker: thread.LastReadMessageID}})
				}
				passed = append(passed, read...)
			}
		}
		if readsThreads {
			threads, read, err := advanceConversationThreads(ctx, qtx, userID, messageIDs, channelIDs)
			if err != nil {
				return err
			}
			pending = append(pending, threads...)
			passed = append(passed, read...)
		}
		moved.threads, err = threadMovesAfter(ctx, qtx, userID, pending)
		return err
	})
	return moved, passed, err
}

// lockConversations takes the conversations' channel rows in id order
// (seq.go), held against every writer and reader there, before a read in
// Activity moves markers in them: a send to one of them waits for the
// transaction, so nothing arrives between the items read and the markers
// moved, and so do a MarkChannelRead and a MarkThreadRead, which write
// the same markers and items in the other order and would otherwise
// deadlock with it.
func lockConversations(ctx context.Context, qtx *dbgen.Queries, channelIDs []string) error {
	for _, channelID := range channelIDs {
		if _, err := qtx.LockChannelNoKey(ctx, channelID); err != nil {
			return fmt.Errorf("lock channel: %w", err)
		}
	}
	return nil
}

// advanceConversationThreads moves the person's thread markers in the
// conversations named, which the caller holds (lockConversations), to
// the newest reply of each among messageIDs, the messages whose items the
// request read, through markThreadRead, the step every move of a
// thread's marker takes. It returns where each marker ended up, for
// threadMovesAfter to count, and the items the moves read.
func advanceConversationThreads(ctx context.Context, qtx *dbgen.Queries, userID string, messageIDs, channelIDs []string) ([]threadMove, []string, error) {
	targets, err := qtx.ConversationThreadReadTargets(ctx, dbgen.ConversationThreadReadTargetsParams{
		UserID: userID, MessageIds: messageIDs, ChannelIds: channelIDs,
	})
	if err != nil {
		return nil, nil, fmt.Errorf("conversation thread read targets: %w", err)
	}
	var moves []threadMove
	var read []string
	for _, target := range targets {
		// A conversation: no space, which is all markThreadRead asks of it.
		marker, inThread, err := markThreadRead(ctx, qtx, userID, dbgen.Channel{ID: target.ChannelID}, target.RootMessageID, target.ReplyID)
		if err != nil {
			return nil, nil, err
		}
		moves = append(moves, threadMove{channelID: target.ChannelID, marker: marker})
		read = append(read, inThread...)
	}
	return moves, read, nil
}

// markActivityCardsRead reads the cards named. A thread's card in a
// conversation moves the thread's marker as Mark all read on Threads
// does, to the newest of its replies whose item it read, so it takes the
// conversations' rows first (lockConversations); cards of anything else
// move no marker.
func (s *Service) markActivityCardsRead(ctx context.Context, userID string, cards dbgen.MarkActivityCardsReadParams) ([]string, []threadMove, error) {
	ids := func(rows []dbgen.MarkActivityCardsReadRow) (items, messages []string) {
		for _, row := range rows {
			items = append(items, row.ID)
			messages = append(messages, row.MessageID)
		}
		return items, messages
	}
	if len(cards.ThreadRootIds) == 0 {
		rows, err := s.q.MarkActivityCardsRead(ctx, cards)
		if err != nil {
			return nil, nil, fmt.Errorf("mark cards read: %w", err)
		}
		read, _ := ids(rows)
		return read, nil, nil
	}
	var read []string
	var threads []threadMove
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		channelIDs, err := qtx.ListThreadConversations(ctx, dbgen.ListThreadConversationsParams{UserID: userID, RootIds: cards.ThreadRootIds})
		if err != nil {
			return fmt.Errorf("list thread conversations: %w", err)
		}
		if err := lockConversations(ctx, qtx, channelIDs); err != nil {
			return err
		}
		rows, err := qtx.MarkActivityCardsRead(ctx, cards)
		if err != nil {
			return fmt.Errorf("mark cards read: %w", err)
		}
		var messageIDs []string
		read, messageIDs = ids(rows)
		if len(channelIDs) == 0 || len(messageIDs) == 0 {
			return nil
		}
		var passed []string
		if threads, passed, err = advanceConversationThreads(ctx, qtx, userID, messageIDs, channelIDs); err != nil {
			return err
		}
		read = append(read, passed...)
		threads, err = threadMovesAfter(ctx, qtx, userID, threads)
		return err
	})
	return read, threads, err
}

// publishMarkerMoves tells the person's other tabs and devices about
// each marker a read in Activity moved, as MarkChannelRead and
// MarkThreadRead do.
func (s *Service) publishMarkerMoves(userID string, moved markerMoves) {
	for _, conversation := range moved.conversations {
		// A conversation has no space, and publishChannelRead needs only
		// the channel's id and space.
		s.publishChannelRead(userID, dbgen.Channel{ID: conversation.channelID}, channelRead{marker: conversation.marker})
	}
	// Each after its conversation's ChannelRead. Conversations have no
	// space.
	for _, thread := range moved.threads {
		s.publishThreadRead(userID, "", thread.channelID, thread.read)
	}
}
