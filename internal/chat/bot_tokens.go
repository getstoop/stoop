package chat

import (
	"context"
	"log/slog"

	"github.com/jackc/pgx/v5"

	"github.com/getstoop/stoop/internal/authctx"
)

// BotTokens is chat's port onto auth for the tokens a bot holds: each is
// bound to the membership it was minted under and stops when that row
// goes; this deletes what is left. A reminder or an event a bot token
// set is checked against it when due.
type BotTokens interface {
	// DeleteDeadTokens deletes userID's bot tokens whose membership ended.
	// A token of a membership held now is never touched, and a person
	// holds none.
	DeleteDeadTokens(ctx context.Context, userID string) error
	// BotToken is a bot token by id, as a request with it would carry
	// it, and the bot that holds it; found is false once it is revoked.
	BotToken(ctx context.Context, id string) (cred authctx.Credential, holderID string, found bool, err error)
	// RunningBotTokenIn is BotToken read in chat's transaction tx, and
	// found only while the bot runs. A bot's row posted later is judged
	// with it under the channel's lock.
	RunningBotTokenIn(ctx context.Context, tx pgx.Tx, id string) (cred authctx.Credential, holderID string, found bool, err error)
}

// UseBotTokens wires the bot token port.
func (s *Service) UseBotTokens(b BotTokens) { s.botTokens = b }

// deleteDeadTokens deletes a departed member's dead tokens once the
// removal has committed. They already reach nothing: each was bound to
// the membership row the removal deleted. A failure is logged, and the
// integrations sweep deletes them on its next run.
func (s *Service) deleteDeadTokens(ctx context.Context, spaceID, userID string) {
	if s.botTokens == nil {
		return
	}
	ctx, cancel := cleanupCtx(ctx)
	defer cancel()
	if err := s.botTokens.DeleteDeadTokens(ctx, userID); err != nil {
		slog.Default().Warn("could not delete a departed member's dead tokens",
			"space_id", spaceID, "user_id", userID, "err", err)
	}
}
