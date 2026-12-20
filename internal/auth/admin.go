package auth

import (
	"context"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"

	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/rowid"
)

// AccountSummary is what the instance module's user administration sees.
type AccountSummary struct {
	ID            string
	Username      string
	DisplayName   string
	Role          authctx.Role
	Kind          authctx.IdentityKind
	CreatedAt     time.Time
	DeactivatedAt *time.Time
	// DeletedAt: the person deleted the account. It stays deactivated.
	DeletedAt *time.Time
	// UsernameFrozen: an admin locked self-service renames.
	UsernameFrozen bool
	// HasPassword is false for a provider-created account with none yet.
	HasPassword bool
	// Self-described. An admin may read them to decide whether to clear
	// them, and clear them; never write them.
	Pronouns string
	Bio      string
	// PersonalTokens counts the account's personal tokens, expired ones included.
	PersonalTokens int
	// IsOwner: the server owner, whom no admin can demote, deactivate or
	// reset.
	IsOwner bool
	// Email is the confirmed address; empty when none.
	Email string
	// LastActiveAt: the last signed-in use of the app; nil when none.
	LastActiveAt *time.Time
	// Stopped: a bot that is not deactivated whose creator is. Set by
	// ListAccounts only.
	Stopped bool
}

func (s *Service) ListAccounts(ctx context.Context) ([]AccountSummary, error) {
	rows, err := s.q.ListUsers(ctx)
	if err != nil {
		return nil, fmt.Errorf("list users: %w", err)
	}
	counts, err := s.q.CountPersonalTokensByHolder(ctx)
	if err != nil {
		return nil, fmt.Errorf("count tokens: %w", err)
	}
	byHolder := make(map[string]int, len(counts))
	for _, c := range counts {
		byHolder[c.HolderID] = int(c.N)
	}
	var bots []dbgen.User
	for _, row := range rows {
		if row.Kind == string(authctx.KindBot) {
			bots = append(bots, row)
		}
	}
	stopped, err := s.botsFrom(ctx, bots)
	if err != nil {
		return nil, err
	}
	byBot := make(map[string]bool, len(stopped))
	for _, bot := range stopped {
		byBot[bot.ID] = bot.Stopped
	}
	out := make([]AccountSummary, len(rows))
	for i, r := range rows {
		out[i] = toSummary(r)
		out[i].PersonalTokens = byHolder[r.ID]
		out[i].Stopped = byBot[r.ID]
	}
	return out, nil
}

// errOwner is the refusal that keeps the owner in charge whoever else is
// an admin.
var errOwner = connect.NewError(connect.CodeFailedPrecondition,
	errors.New("that's the server owner; they have to hand ownership to another admin first"))

// errLastAdmin is the refusal that keeps a server administrable.
var errLastAdmin = connect.NewError(connect.CodeFailedPrecondition,
	errors.New("that's the last active admin; promote someone else first"))

// SetAccountRole changes an account's instance role. A bot never holds
// the admin role: its reach is the spaces it has been put in, and the
// instance actions belong to a person's own token. A demotion runs under
// the admin guard and deactivates the bots the person created, for good.
func (s *Service) SetAccountRole(ctx context.Context, userID string, role authctx.Role) (AccountSummary, error) {
	if err := rowid.Require(userID, "user"); err != nil {
		return AccountSummary{}, err
	}
	if role == authctx.RoleMember {
		// The bots they created end in the same transaction, so none
		// outlives its creator's admin role.
		var retired retiredBots
		u, err := s.underAdminGuard(ctx, userID, func(qtx *dbgen.Queries) (dbgen.User, error) {
			var err error
			if retired, err = retireBotsOf(ctx, qtx, userID); err != nil {
				return dbgen.User{}, err
			}
			return qtx.SetUserRole(ctx, dbgen.SetUserRoleParams{ID: userID, Role: string(role)})
		})
		if err != nil {
			return AccountSummary{}, err
		}
		s.announceRetired(ctx, retired)
		return toSummary(u), nil
	}
	target, err := s.q.GetUserByID(ctx, userID)
	if err != nil {
		return AccountSummary{}, apierr.NotFoundOr(err, "user")
	}
	if err := refuseBotTarget(target, "a bot can't be a server admin; a person's own token carries the server actions"); err != nil {
		return AccountSummary{}, err
	}
	u, err := s.q.SetUserRole(ctx, dbgen.SetUserRoleParams{ID: userID, Role: string(role)})
	if err != nil {
		return AccountSummary{}, apierr.NotFoundOr(err, "user")
	}
	return toSummary(u), nil
}

// SetAccountActive deactivates or reactivates an account. Deactivating
// runs under the admin guard and revokes every credential immediately;
// the row (and the user's messages) remain. A deactivated bot is never
// reactivated.
// A person's bots stop while the person is deactivated and run again
// once they are reactivated: nothing of the bots' is written either way.
// Either direction is announced, so other people's lists of people drop
// the account or show it again.
func (s *Service) SetAccountActive(ctx context.Context, userID string, active bool) (AccountSummary, error) {
	if err := rowid.Require(userID, "user"); err != nil {
		return AccountSummary{}, err
	}
	if active {
		cur, err := s.q.GetUserByID(ctx, userID)
		if err != nil {
			return AccountSummary{}, apierr.NotFoundOr(err, "user")
		}
		if cur.DeletedAt != nil {
			return AccountSummary{}, connect.NewError(connect.CodeFailedPrecondition,
				errors.New("they deleted their account; it can't be brought back"))
		}
		// A bot is never written here. One that is not deactivated
		// (active, or stopped with its creator) has nothing to
		// reactivate, and a write would undo a deactivation that
		// commits after the read above: its creator's demotion, say.
		if cur.Kind == string(authctx.KindBot) {
			if cur.DeactivatedAt != nil {
				return AccountSummary{}, errBotStaysDeactivated
			}
			return toSummary(cur), nil
		}
		reactivated, err := s.q.ReactivatePerson(ctx, userID)
		if err != nil {
			return AccountSummary{}, apierr.NotFoundOr(err, "user")
		}
		s.announceMember(ctx, userID)
		return toSummary(reactivated), nil
	}
	deactivated, err := s.deactivate(ctx, userID, func(qtx *dbgen.Queries) (dbgen.User, error) {
		return qtx.DeactivateUser(ctx, userID)
	})
	if err != nil {
		return AccountSummary{}, err
	}
	return toSummary(deactivated), nil
}

// EnsureDeactivated is SetAccountActive's deactivation, with the same
// refusals under the same guard, for a caller that may be retrying: an
// account deactivated already keeps the time it was, and every
// credential is revoked either way, so a retry after a failed revocation
// still ends with the person signed out everywhere. Exposed for chat's
// AccountDeactivator port (a report of the person).
func (s *Service) EnsureDeactivated(ctx context.Context, userID string) error {
	if err := rowid.Require(userID, "user"); err != nil {
		return err
	}
	_, err := s.deactivate(ctx, userID, func(qtx *dbgen.Queries) (dbgen.User, error) {
		return qtx.EnsureUserDeactivated(ctx, userID)
	})
	return err
}

// deactivate is every deactivation by an admin: the write under the
// admin guard, then the person out of their calls and every credential
// revoked. What else deactivating must do belongs here, so both callers
// (the Accounts page, a report of the person) do it.
func (s *Service) deactivate(ctx context.Context, userID string, write func(qtx *dbgen.Queries) (dbgen.User, error)) (dbgen.User, error) {
	written, err := s.underAdminGuard(ctx, userID, write)
	if err != nil {
		return dbgen.User{}, err
	}
	// Committed: other people's lists drop the account now.
	s.announceMember(ctx, userID)
	// The account is deactivated from here on, so the person leaves their
	// calls, and the bots they created with them, whether or not revoking
	// the credentials below succeeds. The media room is the SFU's:
	// closing sockets does not end a call.
	defer s.evictWithBots(ctx, userID)
	if err := s.revokeAll(ctx, userID); err != nil {
		return dbgen.User{}, err
	}
	return written, nil
}

// underAdminGuard runs a write that could remove an admin (a demotion, a
// deactivation) in one transaction with the count that decides whether
// it may: the roster lock makes the check and the write one step, so two
// admins demoting each other at once can't leave a server with none.
func (s *Service) underAdminGuard(ctx context.Context, targetID string, write func(qtx *dbgen.Queries) (dbgen.User, error)) (dbgen.User, error) {
	var written dbgen.User
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if err := qtx.LockAdminRoster(ctx); err != nil {
			return fmt.Errorf("lock admin roster: %w", err)
		}
		target, err := qtx.GetUserByID(ctx, targetID)
		if err != nil {
			return apierr.NotFoundOr(err, "user")
		}
		if target.IsOwner {
			return errOwner
		}
		if authctx.Role(target.Role) == authctx.RoleAdmin && target.DeactivatedAt == nil {
			admins, err := qtx.CountAdmins(ctx)
			if err != nil {
				return fmt.Errorf("count admins: %w", err)
			}
			if admins <= 1 {
				return errLastAdmin
			}
		}
		written, err = write(qtx)
		if err != nil {
			return apierr.NotFoundOr(err, "user")
		}
		return nil
	})
	if err != nil {
		return dbgen.User{}, err
	}
	return written, nil
}

// RenameAccount changes an account's username and/or display name on an
// admin's behalf — same rules as the profile page's own rename. A
// deleted account may be renamed too, which is how an admin releases the
// username it holds.
func (s *Service) RenameAccount(ctx context.Context, userID string, username, displayName *string) (AccountSummary, error) {
	if err := rowid.Require(userID, "user"); err != nil {
		return AccountSummary{}, err
	}
	current, err := s.q.GetUserByID(ctx, userID)
	if err != nil {
		return AccountSummary{}, apierr.NotFoundOr(err, "user")
	}
	change, err := renameFrom(username, displayName)
	if err != nil {
		return AccountSummary{}, err
	}
	// A deleted account shows its username as its name (DeleteAccount), so
	// moving it off a username moves the display name with it: the old
	// name is then free in both places for whoever it is released to.
	if current.DeletedAt != nil && change.username != nil {
		change.displayName = change.username
	}
	var renamed dbgen.User
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		renamed, err = change.apply(ctx, qtx, current)
		return err
	})
	if err != nil {
		return AccountSummary{}, err
	}
	s.announceRename(ctx, current, renamed)
	return toSummary(renamed), nil
}

// ClearAccountProfile empties an account's pronouns and/or bio on an
// admin's behalf. It only ever writes the empty string: an admin needs to
// take down a slur, and nobody needs an admin authoring someone's
// self-description. Clearing neither is a no-op, not an error.
func (s *Service) ClearAccountProfile(ctx context.Context, userID string, pronouns, bio bool) (AccountSummary, error) {
	if err := rowid.Require(userID, "user"); err != nil {
		return AccountSummary{}, err
	}
	empty := ""
	arg := dbgen.UpdateUserProfileParams{ID: userID}
	if pronouns {
		arg.Pronouns = &empty
	}
	if bio {
		arg.Bio = &empty
	}
	u, err := s.q.UpdateUserProfile(ctx, arg)
	if err != nil {
		return AccountSummary{}, apierr.NotFoundOr(err, "user")
	}
	return toSummary(u), nil
}

// SetAccountUsernameFrozen locks or unlocks self-service renames on an
// account. Policy (no freezing admins) is enforced by the instance module.
func (s *Service) SetAccountUsernameFrozen(ctx context.Context, userID string, frozen bool) (AccountSummary, error) {
	if err := rowid.Require(userID, "user"); err != nil {
		return AccountSummary{}, err
	}
	target, err := s.q.GetUserByID(ctx, userID)
	if err != nil {
		return AccountSummary{}, apierr.NotFoundOr(err, "user")
	}
	if err := refuseBotTarget(target, "a bot never renames itself, so there is nothing to freeze"); err != nil {
		return AccountSummary{}, err
	}
	u, err := s.q.SetUsernameFrozen(ctx, dbgen.SetUsernameFrozenParams{ID: userID, UsernameFrozen: frozen})
	if err != nil {
		return AccountSummary{}, apierr.NotFoundOr(err, "user")
	}
	return toSummary(u), nil
}

func toSummary(u dbgen.User) AccountSummary {
	return AccountSummary{
		ID: u.ID, Username: u.Username, DisplayName: u.DisplayName,
		Role: authctx.Role(u.Role), Kind: authctx.IdentityKind(u.Kind), CreatedAt: u.CreatedAt, DeactivatedAt: u.DeactivatedAt,
		DeletedAt:      u.DeletedAt,
		UsernameFrozen: u.UsernameFrozen,
		HasPassword:    u.PasswordHash != nil,
		Pronouns:       u.Pronouns,
		Bio:            u.Bio,
		IsOwner:        u.IsOwner,
		Email:          deref(u.Email),
		LastActiveAt:   u.LastActiveAt,
	}
}

// SetRoleByUsername is the CLI recovery path (stoop admin promote/demote):
// SetAccountRole by name, with its refusals as plain sentences.
func (s *Service) SetRoleByUsername(ctx context.Context, username string, role authctx.Role) (AccountSummary, error) {
	account, err := s.userByUsername(ctx, username)
	if err != nil {
		return AccountSummary{}, err
	}
	out, err := s.SetAccountRole(ctx, account.ID, role)
	var cerr *connect.Error
	if errors.As(err, &cerr) {
		return AccountSummary{}, errors.New(cerr.Message())
	}
	return out, err
}
