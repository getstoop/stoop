package auth

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect"

	"github.com/getstoop/stoop/internal/authctx"
)

// Required email: while the server requires an address and can send the
// link to confirm one, a person who is not an admin and has no confirmed
// address is held, and only the procedures marked WhileHeld serve them.
// See docs/architecture/identity.md → Email address.

// EmailRequirement is auth's port for the require_email setting; backed by
// instance. Nil means the server requires none.
type EmailRequirement interface {
	RequireEmail(ctx context.Context) (bool, error)
}

// UseEmailRequirement wires the port. Set once at startup.
func (s *Service) UseEmailRequirement(p EmailRequirement) { s.requirement = p }

// emailRequired reports whether the server holds people without an
// address right now: the setting is on and a link to confirm one can be
// sent.
func (s *Service) emailRequired(ctx context.Context) (bool, error) {
	if s.requirement == nil {
		return false, nil
	}
	on, err := s.requirement.RequireEmail(ctx)
	if err != nil || !on {
		return false, err
	}
	return s.canSendLinks(ctx)
}

// heldUnlessAddressed reports whether an account of this role and kind,
// without a confirmed address, would be held. Admins and bots never are.
func (s *Service) heldUnlessAddressed(ctx context.Context, role authctx.Role, kind authctx.IdentityKind) (bool, error) {
	if kind != authctx.KindPerson || role == authctx.RoleAdmin {
		return false, nil
	}
	return s.emailRequired(ctx)
}

// errEmailRequired is the interceptor's refusal of a held caller.
func errEmailRequired() error {
	err := connect.NewError(connect.CodeFailedPrecondition, authctx.ErrEmailRequired)
	// Machine-readable, like Stoop-Confirm, so a client can show its email
	// step wherever the refusal comes from.
	err.Meta().Set(authctx.EmailHeader, "required")
	return err
}

// refuseLeavingHeld refuses a removal of the caller's address that would
// leave them held.
func (s *Service) refuseLeavingHeld(ctx context.Context) error {
	id, _ := authctx.From(ctx)
	held, err := s.heldUnlessAddressed(ctx, id.Role, id.Kind)
	if err != nil {
		return fmt.Errorf("read email requirement: %w", err)
	}
	if held {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("This server requires an email address."))
	}
	return nil
}
