// Package authctx is the contract through which modules read who is calling
// and what they called with: the identity, its credential, and the action
// vocabulary both are measured against. It plays the role a shared proto
// would play between separate services: everything may import it, and it
// imports nothing outside the standard library.
package authctx

import (
	"context"
	"errors"
)

// ErrNoSession is what a credential check answers when there is no usable
// credential: none sent, unknown, expired, or the wrong kind. Any other
// error means the check itself failed, and says nothing about the caller.
var ErrNoSession = errors.New("no session")

// ErrEmailRequired is the answer about a held caller (Identity.Held) on a
// path that serves none: signed in, but nothing works until an address is
// confirmed.
var ErrEmailRequired = errors.New("Add an email address to carry on.")

// EmailHeader marks a refusal for want of an email address, with the
// value "required", wherever it comes from.
const EmailHeader = "Stoop-Email"

// EmailTaken is EmailHeader's value on ConfirmEmail's refusal of an
// address another account holds.
const EmailTaken = "taken"

// Role is the instance-level user type. Admins operate the server
// (settings, users) and inherit admin in every space; see
// docs/architecture/permissions.md.
type Role string

const (
	RoleMember Role = "member"
	RoleAdmin  Role = "admin"
)

// IdentityKind separates people from bots. Only people sign in.
type IdentityKind string

const (
	KindPerson IdentityKind = "person"
	KindBot    IdentityKind = "bot"
)

type Identity struct {
	UserID string
	// SessionID is the credential's id when it is a session, else "".
	SessionID  string
	Role       Role
	Kind       IdentityKind
	Credential Credential
	// Held is a person this server requires an email address of who has
	// no confirmed one: only Rule.WhileHeld procedures serve them.
	Held bool
}

type ctxKey struct{}

func WithIdentity(ctx context.Context, id Identity) context.Context {
	return context.WithValue(ctx, ctxKey{}, id)
}

func From(ctx context.Context) (Identity, bool) {
	id, ok := ctx.Value(ctxKey{}).(Identity)
	return id, ok
}

// UserID returns the authenticated user's ID, or "" if unauthenticated.
func UserID(ctx context.Context) string {
	id, _ := From(ctx)
	return id.UserID
}

// IsAdmin reports whether the authenticated user is an instance admin. It is
// a fact about the identity; decide with Allows or chat's requirePermission.
func IsAdmin(ctx context.Context) bool {
	id, _ := From(ctx)
	return id.Role == RoleAdmin
}

type secureKey struct{}

// WithSecureTransport records whether the request arrived over TLS, so
// cookies can be marked Secure per request rather than per deployment.
func WithSecureTransport(ctx context.Context, secure bool) context.Context {
	return context.WithValue(ctx, secureKey{}, secure)
}

// SecureTransport reports whether the request arrived over TLS.
func SecureTransport(ctx context.Context) bool {
	secure, _ := ctx.Value(secureKey{}).(bool)
	return secure
}
