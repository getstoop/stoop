package chat

import (
	"context"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/rowid"
)

const (
	// Read cards go back this far, and a tab lists at most this many.
	activityCardWindow = 7 * 24 * time.Hour
	readCardLimit      = 50
	// A card carries its newest items; item_count says how many it stands for.
	cardItemLimit = 5
	// Every unread card is listed; this guards the response against a
	// runaway account. The badge flags stay true past it.
	unreadCardLimit = 1000

	// A card's kind as ListActivityCards names it, and as its key starts.
	cardKindDM       = "dm"
	cardKindThread   = "thread"
	cardKindMentions = "mentions"
)

// ListActivityCards is one tab of the Activity sidebar: the caller's
// activity items grouped by place (the query says how), every card with
// something unread and then the recent read ones, with what both tabs'
// badges show. An unspecified tab is For you, the one that opens first.
func (s *Service) ListActivityCards(ctx context.Context, req *connect.Request[chatv1.ListActivityCardsRequest]) (*connect.Response[chatv1.ListActivityCardsResponse], error) {
	userID := authctx.UserID(ctx)
	// Every card previews a message in a space, so the list needs
	// messages.read beside activity.read. It asks for dms.read too, as
	// activity.read has always come with both: a session has them, and a
	// token is only ever minted with all three together.
	if !authctx.Covers(ctx, authctx.MessagesRead) || !authctx.Covers(ctx, authctx.DMsRead) {
		return nil, connect.NewError(connect.CodePermissionDenied, errActivityNeedsReads)
	}
	rows, err := s.q.ListActivityCards(ctx, dbgen.ListActivityCardsParams{
		UserID: userID, Threads: req.Msg.Tab == chatv1.ActivityTab_ACTIVITY_TAB_THREADS,
		Since:           cutoffID(time.Now().Add(-activityCardWindow)),
		UnreadCardLimit: unreadCardLimit, ReadCardLimit: readCardLimit, ItemLimit: cardItemLimit,
	})
	if err != nil {
		return nil, fmt.Errorf("list activity cards: %w", err)
	}
	cards, err := s.renderActivityCards(ctx, rows)
	if err != nil {
		return nil, err
	}
	alerts, err := s.q.ActivityAlerts(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("activity alerts: %w", err)
	}
	return connect.NewResponse(&chatv1.ListActivityCardsResponse{
		Cards: cards, ForYouAlert: alerts.ForYou, ThreadsAlert: alerts.ThreadsAlert, ThreadsUnread: alerts.ThreadsUnread,
	}), nil
}

// renderActivityCards folds ListActivityCards' rows, which come card by
// card with each card's newest item first, into cards. The items are
// rendered as one activity item is anywhere else (renderActivity).
func (s *Service) renderActivityCards(ctx context.Context, rows []dbgen.ListActivityCardsRow) ([]*chatv1.ActivityCard, error) {
	feed := make([]activityRow, len(rows))
	for index, row := range rows {
		feed[index] = activityRow{
			ActivityItem: dbgen.ActivityItem{
				ID: row.ID, Kind: row.Kind, SpaceID: row.SpaceID, ChannelID: row.ChannelID,
				MessageID: row.MessageID, ActorID: row.ActorID, CreatedAt: row.CreatedAt, ReadAt: row.ReadAt,
			},
			MessageContent: &row.MessageContent, MessageKind: row.MessageKind, MessageData: row.MessageData,
			MessageThreadRootID: row.MessageThreadRootID, MessageInChannel: row.MessageInChannel, MessageFirstFileID: row.MessageFirstFileID,
		}
	}
	items, err := s.renderActivity(ctx, feed)
	if err != nil {
		return nil, err
	}
	var cards []*chatv1.ActivityCard
	var card *chatv1.ActivityCard
	var rootIDs []string
	for index, row := range rows {
		item := items[index]
		if row.Kind == activityKindMention {
			item.MentionsEntireChannel, item.MentionsHere = row.MentionsEntireChannel, row.MentionsHere
		}
		if key := activityCardKey(row); card == nil || card.Key != key {
			card = &chatv1.ActivityCard{
				Key: key, Kind: chatv1.ActivityCardKind_ACTIVITY_CARD_KIND_MENTIONS,
				SpaceId: item.SpaceId, ChannelId: item.ChannelId,
				Unread: row.NewCount > 0, NewCount: row.NewCount, ItemCount: row.ItemCount,
				LatestAt: timestamppb.New(row.CreatedAt),
			}
			switch row.CardKind {
			case cardKindDM:
				card.Kind = chatv1.ActivityCardKind_ACTIVITY_CARD_KIND_DM
			case cardKindThread:
				card.Kind = chatv1.ActivityCardKind_ACTIVITY_CARD_KIND_THREAD
				card.ThreadRootId, card.AtYou = row.CardRef, row.AtYou
				if card.Unread {
					card.FirstUnreadMessageId = row.FirstUnreadMessageID
				}
				rootIDs = append(rootIDs, row.CardRef)
			}
			cards = append(cards, card)
		}
		card.Items = append(card.Items, item)
	}
	previews, err := s.threadRootPreviews(ctx, rootIDs)
	if err != nil {
		return nil, err
	}
	for _, card := range cards {
		card.RootPreview = previews[card.ThreadRootId]
	}
	return cards, nil
}

// activityCardKey is the place key of a row's card, which stays the same
// from one listing to the next.
func activityCardKey(row dbgen.ListActivityCardsRow) string {
	switch row.CardKind {
	case cardKindDM, cardKindThread:
		return row.CardKind + ":" + row.CardRef
	}
	state := "read"
	if row.NewCount > 0 {
		state = "unread"
	}
	return cardKindMentions + ":" + *row.ChannelID + ":" + row.CardRef + ":" + state
}

// activityCardsNamed reads card keys back into the places they name, for
// MarkActivityCardsRead; nil when none of them names one. A key that is
// not one activityCardKey writes names nothing, and neither does a read
// card of mentions, which has nothing unread on it.
func activityCardsNamed(userID string, keys []string) *dbgen.MarkActivityCardsReadParams {
	cards := dbgen.MarkActivityCardsReadParams{UserID: userID}
	named := false
	for _, key := range keys {
		parts := strings.Split(key, ":")
		for _, id := range parts[1:min(len(parts), 3)] {
			if !rowid.Is(id) {
				parts = nil
			}
		}
		switch {
		case len(parts) == 2 && parts[0] == cardKindDM:
			cards.DmChannelIds = append(cards.DmChannelIds, parts[1])
		case len(parts) == 2 && parts[0] == cardKindThread:
			cards.ThreadRootIds = append(cards.ThreadRootIds, parts[1])
		case len(parts) == 4 && parts[0] == cardKindMentions && parts[3] == "unread":
			cards.MentionChannelIds = append(cards.MentionChannelIds, parts[1])
			cards.MentionActorIds = append(cards.MentionActorIds, parts[2])
		default:
			continue
		}
		named = true
	}
	if !named {
		return nil
	}
	return &cards
}

// threadRootPreviews is each thread root's excerpt, worded as an activity
// item's preview is; a deleted root has none.
func (s *Service) threadRootPreviews(ctx context.Context, rootIDs []string) (map[string]string, error) {
	if len(rootIDs) == 0 {
		return nil, nil
	}
	roots, err := s.q.ListActivityThreadRoots(ctx, rootIDs)
	if err != nil {
		return nil, fmt.Errorf("list thread roots: %w", err)
	}
	var fileIDs, contents []string
	for _, root := range roots {
		if root.FirstFileID != "" {
			fileIDs = append(fileIDs, root.FirstFileID)
		}
		if holdsTokens(root.Kind) {
			contents = append(contents, root.Content)
		}
	}
	files, err := s.fileRecords(ctx, fileIDs)
	if err != nil {
		return nil, err
	}
	names, err := s.mentionNames(ctx, contents...)
	if err != nil {
		return nil, err
	}
	previews := make(map[string]string, len(roots))
	for _, root := range roots {
		previews[root.ID] = names.preview(root.Kind, root.Data, root.Content, files[root.FirstFileID].label())
	}
	return previews, nil
}
