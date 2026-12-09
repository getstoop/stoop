package auth

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db"
	"github.com/getstoop/stoop/internal/dbgen"
)

// errEmailLinkSpent covers a bad, used, expired or superseded link alike.
var errEmailLinkSpent = connect.NewError(connect.CodeFailedPrecondition,
	errors.New("This link has expired or was already used."))

// errEmailInUse is the one place that says an address is taken: only the
// inbox's owner gets this far. Marked like errEmailRequired, so a client
// can tell it from every other refusal.
var errEmailInUse = func() *connect.Error {
	err := connect.NewError(connect.CodeAlreadyExists,
		errors.New("This address is already in use by another account."))
	err.Meta().Set(authctx.EmailHeader, authctx.EmailTaken)
	return err
}()

// errNotCallersLink ends an only_if_mine confirmation of a link that is
// not the caller's, rolling back with nothing changed.
var errNotCallersLink = errors.New("not the caller's link")

// ConfirmEmail confirms on the token alone. With only_if_mine it first
// asks whose link this is: for anyone but a session of the token's
// account, an unknown token included, it changes nothing and answers
// confirmed=false. For that account it goes on as the plain call does.
func (s *Service) ConfirmEmail(ctx context.Context, req *connect.Request[authv1.ConfirmEmailRequest]) (*connect.Response[authv1.ConfirmEmailResponse], error) {
	token := strings.TrimSpace(req.Msg.Token)
	notMine := connect.NewResponse(&authv1.ConfirmEmailResponse{})
	caller, _ := authctx.From(ctx)
	if req.Msg.OnlyIfMine && caller.SessionID == "" {
		return notMine, nil
	}
	if token == "" {
		if req.Msg.OnlyIfMine {
			return notMine, nil
		}
		return nil, errEmailLinkSpent
	}
	var link dbgen.GetConfirmableEmailTokenRow
	err := db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		qtx := s.q.WithTx(tx)
		owner, err := qtx.EmailTokenOwner(ctx, dbgen.EmailTokenOwnerParams{TokenHash: hashToken(token), Purpose: confirmEmailPurpose})
		if errors.Is(err, pgx.ErrNoRows) {
			if req.Msg.OnlyIfMine {
				return errNotCallersLink
			}
			return errEmailLinkSpent
		}
		if err != nil {
			return fmt.Errorf("look up link: %w", err)
		}
		if req.Msg.OnlyIfMine && owner != caller.UserID {
			return errNotCallersLink
		}
		// The account before the link, as every other address change does.
		if _, err := qtx.LockUserEmail(ctx, owner); err != nil {
			return fmt.Errorf("lock account: %w", err)
		}
		link, err = qtx.GetConfirmableEmailToken(ctx, dbgen.GetConfirmableEmailTokenParams{
			TokenHash: hashToken(token), Purpose: confirmEmailPurpose,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return errEmailLinkSpent
		}
		if err != nil {
			return fmt.Errorf("look up link: %w", err)
		}
		taken, err := qtx.EmailConfirmedElsewhere(ctx, dbgen.EmailConfirmedElsewhereParams{Address: link.Address, UserID: link.UserID})
		if err != nil {
			return fmt.Errorf("check address: %w", err)
		}
		if taken {
			return errEmailInUse
		}
		if err := qtx.ConfirmPendingEmail(ctx, link.UserID); err != nil {
			if db.HasCode(err, db.UniqueViolation) {
				return errEmailInUse
			}
			return fmt.Errorf("confirm email: %w", err)
		}
		if err := qtx.MarkEmailTokenUsed(ctx, link.ID); err != nil {
			return fmt.Errorf("use link: %w", err)
		}
		if err := qtx.DeleteOtherEmailTokens(ctx, dbgen.DeleteOtherEmailTokensParams{
			UserID: link.UserID, Purpose: confirmEmailPurpose, KeepID: link.ID,
		}); err != nil {
			return fmt.Errorf("revoke other links: %w", err)
		}
		// Reset links went to the address this one replaces.
		if err := qtx.DeleteUserEmailTokens(ctx, dbgen.DeleteUserEmailTokensParams{UserID: link.UserID, Purpose: resetPasswordPurpose}); err != nil {
			return fmt.Errorf("revoke reset links: %w", err)
		}
		if link.PreviousEmail == nil || strings.EqualFold(*link.PreviousEmail, link.Address) {
			return nil
		}
		return s.queueEmailChanged(ctx, tx, link.UserID, link.PreviousEmail)
	})
	if errors.Is(err, errNotCallersLink) {
		return notMine, nil
	}
	if errors.Is(err, errEmailInUse) {
		// The refusal rolled back. An address that can never be confirmed
		// stops waiting, so the account can ask for another.
		if err := s.dropTakenPendingEmail(ctx, link.UserID, link.Address); err != nil {
			return nil, err
		}
	}
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&authv1.ConfirmEmailResponse{Confirmed: true}), nil
}

// dropTakenPendingEmail clears userID's pending address and its links
// while that address is still the one waiting: one asked for since stays.
func (s *Service) dropTakenPendingEmail(ctx context.Context, userID, address string) error {
	return db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		qtx := s.q.WithTx(tx)
		current, err := qtx.LockUserEmail(ctx, userID)
		if err != nil {
			return fmt.Errorf("lock account: %w", err)
		}
		if current.PendingEmail == nil || !strings.EqualFold(*current.PendingEmail, address) {
			return nil
		}
		if err := qtx.ClearPendingEmail(ctx, userID); err != nil {
			return fmt.Errorf("clear pending email: %w", err)
		}
		if err := qtx.DeleteUserEmailTokens(ctx, dbgen.DeleteUserEmailTokensParams{UserID: userID, Purpose: confirmEmailPurpose}); err != nil {
			return fmt.Errorf("revoke links: %w", err)
		}
		return nil
	})
}
