package auth

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// DeletionPolicy is auth's port for whether people may delete their own
// accounts; backed by instance. Nil means they may.
type DeletionPolicy interface {
	SelfDeletion(ctx context.Context) (bool, error)
}

// AccountDeparture is auth's port onto chat for what a deleted person
// leaves behind: the spaces they own go to someone else, and they leave
// every space. fallbackOwnerID takes a space no space admin can. The
// announcement is a second call, made after the account is marked
// deleted so what clients fetch on hearing it carries the mark; when a
// step after RemovePerson fails, it is made anyway, for an account still
// live, since the spaces have been left either way.
type AccountDeparture interface {
	RemovePerson(ctx context.Context, userID, fallbackOwnerID string) (spaceIDs []string, err error)
	AnnounceDeparture(ctx context.Context, userID string, spaceIDs []string)
}

// VoiceEviction is auth's port onto chat for calls that must end: a
// deactivated account's, in every voice room, and a bot's in the space
// of a token just revoked. It is best-effort and reports nothing, since
// the change has already committed.
type VoiceEviction interface {
	EvictFromVoice(ctx context.Context, userID string)
	// EvictFromSpaceVoice takes the account out of one space's voice
	// rooms: a bot whose token for that space was revoked.
	EvictFromSpaceVoice(ctx context.Context, spaceID, userID string)
}

// UseVoiceEviction wires the port. Set once at startup; nil does nothing.
func (s *Service) UseVoiceEviction(voice VoiceEviction) {
	s.voice = voice
}

// UseDeletionPorts wires both. Set once at startup.
func (s *Service) UseDeletionPorts(policy DeletionPolicy, departure AccountDeparture) {
	s.deletion = policy
	s.departure = departure
}

// DeleteAccount is the caller deleting their own account. The row stays,
// so their messages keep their author and the username stays held;
// everything that was theirs to show goes, and so do their sessions,
// tokens, provider links and email addresses. The spaces they owned are handed on first,
// so a failure there leaves an account that can still be used. The bots
// they created are deactivated with the account, for good.
func (s *Service) DeleteAccount(ctx context.Context, req *connect.Request[authv1.DeleteAccountRequest]) (*connect.Response[authv1.DeleteAccountResponse], error) {
	id, ok := authctx.From(ctx)
	if !ok {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("not logged in"))
	}
	if id.Credential.Kind != authctx.CredentialSession {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("deleting an account needs the app, not a token"))
	}
	if err := refuseBotCaller(ctx, "a bot is removed from Server admin → Integrations"); err != nil {
		return nil, err
	}
	if s.deletion != nil {
		allowed, err := s.deletion.SelfDeletion(ctx)
		if err != nil {
			return nil, err
		}
		if !allowed {
			return nil, connect.NewError(connect.CodePermissionDenied,
				errors.New("this server doesn't let people delete their own accounts; ask an admin"))
		}
	}
	user, err := s.q.GetUserByID(ctx, id.UserID)
	if err != nil {
		return nil, fmt.Errorf("look up user: %w", err)
	}
	if err := s.requireRecentSignIn(ctx, id.SessionID, "delete your account"); err != nil {
		return nil, err
	}
	// The same refusals the locked write below makes, made early: the
	// departure is not undone, so it must not run for an account that
	// then cannot go.
	if user.IsOwner {
		return nil, connect.NewError(connect.CodeFailedPrecondition,
			errors.New("you own this server; hand ownership to another admin first"))
	}
	if authctx.Role(user.Role) == authctx.RoleAdmin {
		n, err := s.q.CountAdmins(ctx)
		if err != nil {
			return nil, fmt.Errorf("count admins: %w", err)
		}
		if n <= 1 {
			return nil, errLastAdmin
		}
	}
	var left []string
	if s.departure != nil {
		fallback, err := s.q.OldestOtherAdmin(ctx, id.UserID)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("find an admin: %w", err)
		}
		if left, err = s.departure.RemovePerson(ctx, id.UserID, fallback); err != nil {
			return nil, err
		}
		// The spaces are left from here on, whatever happens next: they
		// hear it on the way out, after the account is marked deleted
		// when that goes through, and with the account still live when a
		// later step fails (deleting it again finishes the rest).
		defer s.departure.AnnounceDeparture(ctx, id.UserID, left)
	}
	// The bots they created end in the same transaction as the account.
	var retired retiredBots
	if _, err := s.underAdminGuard(ctx, id.UserID, func(qtx *dbgen.Queries) (dbgen.User, error) {
		var err error
		if retired, err = retireBotsOf(ctx, qtx, id.UserID); err != nil {
			return dbgen.User{}, err
		}
		if err := qtx.DeleteUserIdentities(ctx, id.UserID); err != nil {
			return dbgen.User{}, fmt.Errorf("unlink identities: %w", err)
		}
		if err := clearEmail(ctx, qtx, id.UserID); err != nil {
			return dbgen.User{}, err
		}
		return qtx.DeleteAccount(ctx, id.UserID)
	}); err != nil {
		return nil, err
	}
	s.announceRetired(ctx, retired)
	if err := s.revokeAll(ctx, id.UserID); err != nil {
		return nil, err
	}
	return connect.NewResponse(&authv1.DeleteAccountResponse{}), nil
}
