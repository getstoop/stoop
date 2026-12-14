package chat

import (
	"context"
	"log/slog"
)

// BotTokens is chat's port onto auth for the tokens a bot holds for one
// space: they end when its membership does, however it ends.
type BotTokens interface {
	// RevokeSpaceTokens revokes the bot tokens userID holds for spaceID.
	// A person holds none, so for one it finds nothing.
	RevokeSpaceTokens(ctx context.Context, spaceID, userID string) error
}

// UseBotTokens wires the bot token port.
func (s *Service) UseBotTokens(b BotTokens) { s.botTokens = b }

// revokeSpaceTokens deletes a departed member's tokens for the space once
// the removal has committed. They already reach nothing: each is bound
// to the membership row the removal deleted. A failure is logged, and
// the integrations sweep deletes them on its next run.
func (s *Service) revokeSpaceTokens(ctx context.Context, spaceID, userID string) {
	if s.botTokens == nil {
		return
	}
	ctx, cancel := cleanupCtx(ctx)
	defer cancel()
	if err := s.botTokens.RevokeSpaceTokens(ctx, spaceID, userID); err != nil {
		slog.Default().Warn("could not revoke a departed member's tokens for the space",
			"space_id", spaceID, "user_id", userID, "err", err)
	}
}
