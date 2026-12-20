package auth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"connectrpc.com/connect"

	"github.com/getstoop/stoop/internal/dbgen"
)

// A bot's creator: the server admin who made it. A bot runs only while
// it is not deactivated and its creator is not either; the database view
// running_accounts is that rule, read by credential verification and by
// GetUsersByIDs. See docs/architecture/identity.md → A bot's creator.

// errBotStaysDeactivated refuses to reactivate a deactivated bot.
var errBotStaysDeactivated = connect.NewError(connect.CodeFailedPrecondition,
	errors.New("a deactivated bot can't be reactivated"))

// errCreatorNotAdmin refuses a bot whose creator is not an active server
// admin.
var errCreatorNotAdmin = connect.NewError(connect.CodeFailedPrecondition,
	errors.New("only an active server admin can create a bot"))

// isStopped is an account that is not deactivated and still does not
// run: a bot whose creator is deactivated. runs is running_accounts'
// answer.
func isStopped(deactivatedAt *time.Time, runs bool) bool {
	return deactivatedAt == nil && !runs
}

// retiredBots is what retiring a person's bots did, to announce once
// the transaction has committed.
type retiredBots struct {
	botIDs  []string
	revoked []dbgen.DeleteCredentialsOfHoldersRow
}

// retireBotsOf deactivates every bot the person created and revokes
// what those bots hold, inside the caller's transaction: the person's
// deletion or demotion and their bots' end commit together.
func retireBotsOf(ctx context.Context, qtx *dbgen.Queries, creatorID string) (retiredBots, error) {
	var retired retiredBots
	var err error
	if retired.botIDs, err = qtx.RetireBotsCreatedBy(ctx, &creatorID); err != nil {
		return retiredBots{}, fmt.Errorf("deactivate their bots: %w", err)
	}
	if len(retired.botIDs) == 0 {
		return retired, nil
	}
	if retired.revoked, err = qtx.DeleteCredentialsOfHolders(ctx, retired.botIDs); err != nil {
		return retiredBots{}, fmt.Errorf("revoke their bots' credentials: %w", err)
	}
	return retired, nil
}

// announceRetired tells the gateway about the revoked credentials,
// takes the bots off other people's lists and puts them out of voice.
// Called after the commit.
func (s *Service) announceRetired(ctx context.Context, retired retiredBots) {
	for _, row := range retired.revoked {
		s.announceRevoked(row.ID, row.HolderID)
	}
	for _, botID := range retired.botIDs {
		s.announceMember(ctx, botID)
	}
	if s.voice == nil {
		return
	}
	for _, botID := range retired.botIDs {
		s.voice.EvictFromVoice(ctx, botID)
	}
}

// botListTimeout bounds the read of a deactivated person's bots.
const botListTimeout = 10 * time.Second

// evictWithBots puts a deactivated account out of voice, and with a
// person the bots they created: those stop with them. Best-effort, as
// the port is. The deactivation has committed, so the list is read
// detached from a caller who may have hung up since.
func (s *Service) evictWithBots(ctx context.Context, userID string) {
	if s.voice == nil {
		return
	}
	s.voice.EvictFromVoice(ctx, userID)
	listCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), botListTimeout)
	defer cancel()
	botIDs, err := s.q.ListActiveBotIDsCreatedBy(listCtx, &userID)
	if err != nil {
		slog.Default().Warn("deactivation: could not list the account's bots to put out of voice", "user_id", userID, "err", err)
		return
	}
	for _, botID := range botIDs {
		s.voice.EvictFromVoice(ctx, botID)
	}
}
