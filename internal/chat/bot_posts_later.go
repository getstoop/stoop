package chat

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// What the server posts later in someone's name, with no caller: a
// reminder when it is due and an event's start line. A person's is
// posted as a session of theirs would post it. A bot's is checked
// against the bot token that set it up, recorded on the row
// (docs/architecture/messaging.md → Reminders, Events).

// errPosterGone is the account that set it up no longer being one that
// posts: no such account, a deleted one, a deactivated one, or a bot
// stopped because its creator is deactivated.
var errPosterGone = errors.New("the account is gone, deactivated or stopped")

// errTokenGone is a bot's row whose token is no longer the bot's:
// revoked, or none recorded.
var errTokenGone = errors.New("the bot token that set it up is gone")

// errTokenRevoked answers a request whose own token was revoked while it
// ran, found when the row recording that token is written.
func errTokenRevoked() error {
	return connect.NewError(connect.CodeUnauthenticated, errors.New("this token was revoked"))
}

// botCredentialID is the credential a row records for the caller: a
// bot's token, and nil for a person however they called.
func botCredentialID(ctx context.Context) *string {
	if id, _ := authctx.From(ctx); id.Kind == authctx.KindBot {
		return &id.Credential.ID
	}
	return nil
}

// scheduledPoster is the context a row posted later is checked and
// posted under: the identity of the account that set it up, so every
// access check reads them as the caller. A person's carries no
// credential, so it covers every grant (a reminder applies the one grant
// it recorded itself). A bot's carries the bot token recorded
// (credentialID) as it reads now: its grant, and the space its bound
// reaches while the membership it was minted under lasts.
func (s *Service) scheduledPoster(ctx context.Context, userID string, credentialID *string) (context.Context, *chatv1.MessageAuthor, error) {
	user, found, err := s.lookupUser(ctx, userID)
	if err != nil {
		return nil, nil, fmt.Errorf("look up the account: %w", err)
	}
	if !found || user.Deleted || user.Deactivated || user.Stopped {
		return nil, nil, connect.NewError(connect.CodeFailedPrecondition, errPosterGone)
	}
	role := authctx.RoleMember
	if user.InstanceAdmin {
		role = authctx.RoleAdmin
	}
	identity := authctx.Identity{UserID: user.ID, Role: role, Kind: user.Kind}
	if user.Kind == authctx.KindBot {
		if identity.Credential, err = s.recordedToken(ctx, user.ID, credentialID); err != nil {
			return nil, nil, err
		}
	}
	return authctx.WithIdentity(ctx, identity), authorOf(user), nil
}

// recordedToken is the bot token a row recorded, while it is still that
// bot's.
func (s *Service) recordedToken(ctx context.Context, botID string, credentialID *string) (authctx.Credential, error) {
	if credentialID == nil || s.botTokens == nil {
		return authctx.Credential{}, connect.NewError(connect.CodeFailedPrecondition, errTokenGone)
	}
	cred, holderID, found, err := s.botTokens.BotToken(ctx, *credentialID)
	if err != nil {
		return authctx.Credential{}, fmt.Errorf("look up the recorded token: %w", err)
	}
	if !found || holderID != botID {
		return authctx.Credential{}, connect.NewError(connect.CodeFailedPrecondition, errTokenGone)
	}
	return cred, nil
}

// botMayPostLater asks of a bot's row posted later, by the token it
// recorded, what a post by that bot into the channel needs now: the bot
// runs, the token is its own and reaches the channel, and carries
// messages.post and, in an announcement channel, messages.post_announcements.
// It reads through the pool, so it runs before the transaction that
// posts, which decides again under the lock (botMayPostNow).
func (s *Service) botMayPostLater(ctx context.Context, botID string, credentialID *string, channelID string) error {
	poster, _, err := s.scheduledPoster(ctx, botID, credentialID)
	if err != nil {
		return err
	}
	channel, _, err := s.writableChannel(poster, channelID)
	if err != nil {
		return err
	}
	return s.requirePostPolicy(poster, channel)
}

// errBotRecheck rolls back the claim of a bot's row posted later that
// the check before the lock refused and the decision under it allows:
// the run built nothing to post, so the next run judges it again.
var errBotRecheck = errors.New("the bot's row is allowed now and was not when checked")

// botMayPostNow decides again, in the transaction that posts a bot's row
// and under its channel's lock, everything a post by that bot needs, as
// it all reads now: the token the row records (credentialID) still
// exists, is the bot's and the bot runs (its creator too), the bot is in
// the channel, the token's bound reaches it, and it carries
// messages.post and, if the channel is an announcement channel now,
// messages.post_announcements. A refusal is a connect error the caller
// treats as final; any other error may pass. The Bot role holds both
// actions, so membership is all the role asks.
func (s *Service) botMayPostNow(ctx context.Context, tx pgx.Tx, qtx *dbgen.Queries, botID, channelID string, credentialID *string) error {
	gone := connect.NewError(connect.CodeFailedPrecondition, errTokenGone)
	if credentialID == nil || s.botTokens == nil {
		return gone
	}
	cred, holderID, found, err := s.botTokens.RunningBotTokenIn(ctx, tx, *credentialID)
	if err != nil {
		return err
	}
	if !found || holderID != botID {
		return gone
	}
	channel, err := qtx.GetChannel(ctx, channelID)
	if err != nil {
		return fmt.Errorf("read channel: %w", err)
	}
	member, err := qtx.IsChannelMember(ctx, dbgen.IsChannelMemberParams{ChannelID: channelID, UserID: botID})
	if err != nil {
		return fmt.Errorf("check membership: %w", err)
	}
	if !member || isDM(channel) || !cred.Reaches(spaceOf(channel), channel.ID) {
		return connect.NewError(connect.CodePermissionDenied, authctx.ErrOutOfBounds)
	}
	needs := []authctx.Action{authctx.MessagesPost}
	if channel.PostPolicy == postPolicyAdmins {
		needs = append(needs, authctx.MessagesPostAnnouncements)
	}
	for _, action := range needs {
		if !cred.Covers(action) {
			return connect.NewError(connect.CodePermissionDenied, authctx.Uncovered(action))
		}
	}
	return nil
}

// botDecision folds the decision under the lock (now) into the one made
// before it (before): a refusal now is final and replaces it; allowed
// now after a refusal before is errBotRecheck; an error that may pass is
// returned as it is.
func botDecision(before, now error) (refusal, err error) {
	switch {
	case now == nil && before != nil:
		return before, errBotRecheck
	case now == nil:
		return nil, nil
	case dropsReminder(now):
		return now, nil
	default:
		return before, now
	}
}
