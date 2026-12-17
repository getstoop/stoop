package chat

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

const (
	// The Reactions tab goes back this far and lists at most this many
	// cards.
	reactionCardWindow = 30 * 24 * time.Hour
	reactionCardLimit  = 50
	// A card names its newest reactors, at most this many.
	cardReactorLimit = 3
)

// ListReactionCards is the Activity sidebar's Reactions tab: the
// caller's messages that others reacted to lately, one card each. It
// keeps no read state; reactions never make activity items (ToggleReaction).
func (s *Service) ListReactionCards(ctx context.Context, _ *connect.Request[chatv1.ListReactionCardsRequest]) (*connect.Response[chatv1.ListReactionCardsResponse], error) {
	// As ListActivityCards asks: every card is a message in a space or a
	// direct message.
	if !authctx.Covers(ctx, authctx.MessagesRead) || !authctx.Covers(ctx, authctx.DMsRead) {
		return nil, connect.NewError(connect.CodePermissionDenied, errActivityNeedsReads)
	}
	userID := authctx.UserID(ctx)
	rows, err := s.q.ListReactionCards(ctx, dbgen.ListReactionCardsParams{
		UserID: userID, Since: time.Now().Add(-reactionCardWindow), CardLimit: reactionCardLimit,
	})
	if err != nil {
		return nil, fmt.Errorf("list reaction cards: %w", err)
	}
	cards, err := s.renderReactionCards(ctx, userID, rows)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.ListReactionCardsResponse{Cards: cards}), nil
}

// renderReactionCards is the cards' rows with their reactions grouped,
// their reactors resolved and their previews worded as an activity
// item's.
func (s *Service) renderReactionCards(ctx context.Context, userID string, rows []dbgen.ListReactionCardsRow) ([]*chatv1.ReactionCard, error) {
	messageIDs := make([]string, len(rows))
	var fileIDs, contents []string
	for index, row := range rows {
		messageIDs[index] = row.ID
		if row.FirstFileID != "" {
			fileIDs = append(fileIDs, row.FirstFileID)
		}
		if holdsTokens(row.Kind) {
			contents = append(contents, row.Content)
		}
	}
	reactions, err := s.q.ListCardReactions(ctx, dbgen.ListCardReactionsParams{MessageIds: messageIDs, UserID: userID})
	if err != nil {
		return nil, fmt.Errorf("list card reactions: %w", err)
	}
	byMessage := map[string][]dbgen.ListCardReactionsRow{}
	for _, reaction := range reactions {
		byMessage[reaction.MessageID] = append(byMessage[reaction.MessageID], reaction)
	}
	files, err := s.fileRecords(ctx, fileIDs)
	if err != nil {
		return nil, err
	}
	names, err := s.mentionNames(ctx, contents...)
	if err != nil {
		return nil, err
	}
	cards := make([]*chatv1.ReactionCard, len(rows))
	reactorIDs := map[string]bool{}
	for index, row := range rows {
		card := &chatv1.ReactionCard{
			MessageId: row.ID, ChannelId: row.ChannelID,
			Preview:  names.preview(row.Kind, row.Data, row.Content, files[row.FirstFileID].label()),
			LatestAt: timestamppb.New(row.LatestAt),
		}
		if row.SpaceID != nil {
			card.SpaceId = *row.SpaceID
		}
		if row.ThreadRootID != nil {
			card.ThreadRootId = *row.ThreadRootID
		}
		var reactors []string
		card.Reactions, reactors = groupCardReactions(byMessage[row.ID])
		card.ReactorCount = int32(len(reactors))
		for _, id := range reactors[:min(len(reactors), cardReactorLimit)] {
			card.Reactors = append(card.Reactors, &chatv1.MessageAuthor{Id: id})
			reactorIDs[id] = true
		}
		cards[index] = card
	}
	authors, err := s.resolveAuthors(ctx, slices.Collect(maps.Keys(reactorIDs)))
	if err != nil {
		return nil, err
	}
	for _, card := range cards {
		for index, reactor := range card.Reactors {
			card.Reactors[index] = authorOrUnknown(authors, reactor.Id)
		}
	}
	return cards, nil
}

// groupCardReactions groups a message's reactions, given in the order
// they were added, one entry per emoji: the most-used first, ties the
// most recently added first, each emoji's people in the order they
// reacted. reactors is everyone who reacted, newest reaction first.
func groupCardReactions(reactions []dbgen.ListCardReactionsRow) (groups []*chatv1.Reaction, reactors []string) {
	byEmoji := map[string]*chatv1.Reaction{}
	latest := map[string]int{}
	for index, reaction := range reactions {
		group := byEmoji[reaction.Emoji]
		if group == nil {
			group = &chatv1.Reaction{Emoji: reaction.Emoji}
			byEmoji[reaction.Emoji] = group
			groups = append(groups, group)
		}
		group.UserIds = append(group.UserIds, reaction.UserID)
		latest[reaction.Emoji] = index
	}
	slices.SortFunc(groups, func(first, second *chatv1.Reaction) int {
		if count := len(second.UserIds) - len(first.UserIds); count != 0 {
			return count
		}
		return latest[second.Emoji] - latest[first.Emoji]
	})
	seen := map[string]bool{}
	for index := len(reactions) - 1; index >= 0; index-- {
		if id := reactions[index].UserID; !seen[id] {
			seen[id] = true
			reactors = append(reactors, id)
		}
	}
	return groups, reactors
}
