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

// scheduledPoster is the context a person's row posted later is
// checked and posted under: their identity, so every access check reads
// them as the caller. It carries no credential, so it covers every grant
// (a reminder applies the one grant it recorded itself). A bot's row is
// not checked here but under its channel's lock (botMayPostNow); a bot
// found here has no token recorded, and is refused.
func (s *Service) scheduledPoster(ctx context.Context, userID string) (context.Context, *chatv1.MessageAuthor, error) {
	user, found, err := s.lookupUser(ctx, userID)
	if err != nil {
		return nil, nil, fmt.Errorf("look up the account: %w", err)
	}
	if !found || user.Deleted || user.Deactivated || user.Stopped {
		return nil, nil, connect.NewError(connect.CodeFailedPrecondition, errPosterGone)
	}
	if user.Kind == authctx.KindBot {
		return nil, nil, connect.NewError(connect.CodeFailedPrecondition, errTokenGone)
	}
	role := authctx.RoleMember
	if user.InstanceAdmin {
		role = authctx.RoleAdmin
	}
	return authctx.WithIdentity(ctx, authctx.Identity{UserID: user.ID, Role: role, Kind: user.Kind}), authorOf(user), nil
}

// botPoster is the context a bot's reminder is prepared under before the
// lock: the bot with the token it recorded as that token reads now, or
// with no grant at all when it is gone, so its mentions are checked as
// that token would have them. It decides nothing (botMayPostNow does);
// only a failed read is an error. author is nil for an account not found.
func (s *Service) botPoster(ctx context.Context, botID, credentialID string) (context.Context, *chatv1.MessageAuthor, error) {
	user, found, err := s.lookupUser(ctx, botID)
	if err != nil {
		return nil, nil, fmt.Errorf("look up the bot: %w", err)
	}
	cred := authctx.Credential{ID: credentialID, Kind: authctx.CredentialBotToken, Grants: []authctx.Action{}, Bounded: true}
	if s.botTokens != nil {
		held, holderID, ok, err := s.botTokens.BotToken(ctx, credentialID)
		if err != nil {
			return nil, nil, fmt.Errorf("look up the recorded token: %w", err)
		}
		if ok && holderID == botID {
			cred = held
		}
	}
	var author *chatv1.MessageAuthor
	if found {
		author = authorOf(user)
	}
	identity := authctx.Identity{UserID: botID, Role: authctx.RoleMember, Kind: authctx.KindBot, Credential: cred}
	return authctx.WithIdentity(ctx, identity), author, nil
}

// botMayPostNow is the one decision on a bot's row posted later. It runs
// in the transaction that posts the row, under its channel's lock, on
// everything as it reads then: the token the row records (credentialID)
// exists, is the bot's and the bot runs (its creator too); the channel
// exists and is not a voice channel's chat hidden while voice is off;
// the bot can read it and the token's bound reaches it; and the token
// carries messages.post and, if the channel is an announcement channel
// then, messages.post_announcements. These are the rules a post by the
// bot meets (writableChannel, requirePostPolicy); the Bot role holds
// both actions, so membership is all the role asks. It returns the
// channel as read. A refusal is a connect error and final; any other
// error may pass, and leaves the row for the next run.
func (s *Service) botMayPostNow(ctx context.Context, tx pgx.Tx, qtx *dbgen.Queries, botID, channelID string, credentialID *string) (dbgen.Channel, error) {
	gone := connect.NewError(connect.CodeFailedPrecondition, errTokenGone)
	if credentialID == nil || s.botTokens == nil {
		return dbgen.Channel{}, gone
	}
	cred, holderID, found, err := s.botTokens.RunningBotTokenIn(ctx, tx, *credentialID)
	if err != nil {
		return dbgen.Channel{}, err
	}
	if !found || holderID != botID {
		return dbgen.Channel{}, gone
	}
	channel, err := qtx.GetChannel(ctx, channelID)
	if errors.Is(err, pgx.ErrNoRows) {
		return dbgen.Channel{}, errChannelNotFound()
	}
	if err != nil {
		return dbgen.Channel{}, fmt.Errorf("read channel: %w", err)
	}
	if isDM(channel) {
		return dbgen.Channel{}, errChannelNotFound()
	}
	if isVoice(channel) {
		on := s.voiceAvailable()
		if on {
			if on, err = qtx.SpaceVoiceEnabled(ctx, *channel.SpaceID); err != nil {
				return dbgen.Channel{}, fmt.Errorf("read the space's voice switch: %w", err)
			}
		}
		if !on {
			return dbgen.Channel{}, errChannelNotFound()
		}
	}
	member, err := qtx.IsChannelMember(ctx, dbgen.IsChannelMemberParams{ChannelID: channelID, UserID: botID})
	if err != nil {
		return dbgen.Channel{}, fmt.Errorf("check membership: %w", err)
	}
	if !member {
		return dbgen.Channel{}, errChannelNotFound()
	}
	if !cred.Reaches(spaceOf(channel), channel.ID) {
		return dbgen.Channel{}, connect.NewError(connect.CodePermissionDenied, authctx.ErrOutOfBounds)
	}
	needs := []authctx.Action{authctx.MessagesPost}
	if channel.PostPolicy == postPolicyAdmins {
		needs = append(needs, authctx.MessagesPostAnnouncements)
	}
	for _, action := range needs {
		if !cred.Covers(action) {
			return dbgen.Channel{}, connect.NewError(connect.CodePermissionDenied, authctx.Uncovered(action))
		}
	}
	return channel, nil
}

// refusedOrErr splits botMayPostNow's error: a refusal, which is final,
// or an error that may pass.
func refusedOrErr(err error) (refusal, failure error) {
	if err == nil || dropsReminder(err) {
		return err, nil
	}
	return nil, err
}
