package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"connectrpc.com/connect"
	"github.com/rivo/uniseg"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// maxEmojiBytes bounds a reaction: the longest common emoji (a family or
// flag ZWJ sequence with modifiers) fits comfortably, arbitrary text
// does not.
const maxEmojiBytes = 16

// validateEmoji accepts exactly one grapheme cluster of at most
// maxEmojiBytes, so "👍🏽" and "🇨🇦" pass while "ab" and "👍👍" don't. Skin
// tones and other modifiers make distinct reactions, which is the intent.
// A custom emoji's token is read before this (reactionEmoji).
func validateEmoji(emoji string) error {
	if emoji == "" || len(emoji) > maxEmojiBytes {
		return connect.NewError(connect.CodeInvalidArgument,
			fmt.Errorf("emoji must be a single character of at most %d bytes", maxEmojiBytes))
	}
	if uniseg.GraphemeClusterCount(emoji) != 1 {
		return connect.NewError(connect.CodeInvalidArgument,
			errors.New("emoji must be a single character"))
	}
	return nil
}

// reactionEmoji is what a reaction stores and how it groups: a standard
// emoji as given, or a custom emoji's token, <%ID:name>, with the name
// the server has for it and its ID. A token for no emoji the server has
// is NotFound.
func (s *Service) reactionEmoji(ctx context.Context, emoji string) (stored string, customID *string, err error) {
	if length := tokenLength(emoji); length == 0 || length != len(emoji) {
		return emoji, nil, validateEmoji(emoji)
	}
	kind, id, _ := tokenParts(emoji)
	if kind != emojiToken {
		return "", nil, validateEmoji(emoji)
	}
	row, err := s.q.GetCustomEmoji(ctx, id)
	if err != nil {
		return "", nil, apierr.NotFoundOr(err, "emoji")
	}
	return tokenText(emojiToken, row.ID, row.Name), &row.ID, nil
}

// ToggleReaction adds the caller's reaction if it's absent and removes it
// if it's present, then broadcasts the message's full reaction list.
// Reactions never create activity and never touch unread state.
func (s *Service) ToggleReaction(ctx context.Context, req *connect.Request[chatv1.ToggleReactionRequest]) (*connect.Response[chatv1.ToggleReactionResponse], error) {
	emoji, customID, err := s.reactionEmoji(ctx, req.Msg.Emoji)
	if err != nil {
		return nil, err
	}
	userID := authctx.UserID(ctx)
	msg, err := s.q.GetMessage(ctx, req.Msg.MessageId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "message")
	}
	if msg.DeletedAt != nil {
		return nil, placeholderError()
	}
	channel, participants, err := s.writableChannel(ctx, msg.ChannelID)
	if err != nil {
		return nil, err
	}
	// After the access checks, so the refusal tells only someone who may
	// write here that the row is a system message.
	if err := refuseSystemRow(msg); err != nil {
		return nil, err
	}

	params := dbgen.AddReactionParams{MessageID: msg.ID, UserID: userID, Emoji: emoji, CustomEmojiID: customID}
	var seq int64
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		var err error
		if seq, err = stampMessage(ctx, qtx, channel.ID, msg.ID); err != nil {
			return err
		}
		added, err := qtx.AddReaction(ctx, params)
		if err != nil {
			return fmt.Errorf("add reaction: %w", err)
		}
		if added > 0 {
			return nil
		}
		removed, err := qtx.RemoveReaction(ctx, dbgen.RemoveReactionParams{MessageID: msg.ID, UserID: userID, Emoji: emoji})
		if err != nil {
			return fmt.Errorf("remove reaction: %w", err)
		}
		if removed > 0 {
			return nil
		}
		// Neither added nor there to remove: the emoji was removed or the
		// message became a placeholder after the checks above.
		if customID != nil {
			if _, err := qtx.GetCustomEmoji(ctx, *customID); err != nil {
				return apierr.NotFoundOr(err, "emoji")
			}
		}
		return placeholderError()
	})
	if err != nil {
		return nil, err
	}

	// The toggle is saved: a failed reload answers with no message and
	// sends no event, rather than reporting the save as failed.
	out, err := s.loadMessage(ctx, msg.ID, spaceOf(channel))
	if err != nil {
		slog.Default().Warn("reaction: could not reload message", "message_id", msg.ID, "err", err)
		return connect.NewResponse(&chatv1.ToggleReactionResponse{}), nil
	}
	s.publishTo(channel, participants, events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_ReactionsChanged{
			ReactionsChanged: &realtimev1.ReactionsChanged{
				SpaceId: spaceOf(channel), ChannelId: channel.ID, MessageId: msg.ID,
				Reactions: out.Reactions, Seq: seq,
			},
		},
	}))
	return connect.NewResponse(&chatv1.ToggleReactionResponse{Message: out}), nil
}

// reactionsByMessage loads the grouped reactions for a page of messages
// in one query. Groups come back ordered by emoji, users within a group
// in the order they reacted.
func (s *Service) reactionsByMessage(ctx context.Context, messageIDs []string) (map[string][]*chatv1.Reaction, error) {
	out := map[string][]*chatv1.Reaction{}
	if len(messageIDs) == 0 {
		return out, nil
	}
	rows, err := s.q.ListReactionsForMessages(ctx, messageIDs)
	if err != nil {
		return nil, fmt.Errorf("list reactions: %w", err)
	}
	for _, r := range rows {
		groups := out[r.MessageID]
		if n := len(groups); n > 0 && groups[n-1].Emoji == r.Emoji {
			groups[n-1].UserIds = append(groups[n-1].UserIds, r.UserID)
			continue
		}
		out[r.MessageID] = append(groups, &chatv1.Reaction{Emoji: r.Emoji, UserIds: []string{r.UserID}})
	}
	return out, nil
}
