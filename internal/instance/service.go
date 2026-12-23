// Package instance owns server-level state: whether the instance has been
// set up, admin-editable runtime settings (the registration policy), and
// user administration. It learns about users only through its UserAdmin
// port; the settings table is its own.
package instance

import (
	"sync/atomic"

	"context"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/diag"
	"github.com/getstoop/stoop/internal/trustedproxy"
)

// UserSummary is what the instance module needs to know about an account.
type UserSummary struct {
	ID             string
	Username       string
	DisplayName    string
	Role           authctx.Role
	Kind           authctx.IdentityKind
	CreatedAt      time.Time
	DeactivatedAt  *time.Time
	DeletedAt      *time.Time
	IsOwner        bool
	UsernameFrozen bool
	HasPassword    bool
	Pronouns       string
	Bio            string
	PersonalTokens int
	Email          string
	LastActiveAt   *time.Time
}

// AdminSummary is one of the people who run the server, as any member may
// see them.
type AdminSummary struct {
	ID           string
	Username     string
	DisplayName  string
	AvatarFileID string
	IsOwner      bool
}

// UserAdmin is instance's port onto the auth module, wired in internal/app.
type UserAdmin interface {
	CountUsers(ctx context.Context) (int64, error)
	ListUsers(ctx context.Context) ([]UserSummary, error)
	// ListAdmins lists the active person accounts with the admin role,
	// the owner first, then by display name.
	ListAdmins(ctx context.Context) ([]AdminSummary, error)
	// SetUserRole and SetUserActive refuse to demote or deactivate the
	// last active admin, atomically with the count that decides it.
	SetUserRole(ctx context.Context, userID string, role authctx.Role) (UserSummary, error)
	SetUserActive(ctx context.Context, userID string, active bool) (UserSummary, error)
	// ResetUserPassword sets a temporary password, revokes the account's
	// credentials, and returns the password (shown once).
	ResetUserPassword(ctx context.Context, userID string) (temporary string, user UserSummary, err error)
	// RenameUser changes the username and/or display name; nil leaves a
	// field unchanged.
	RenameUser(ctx context.Context, userID string, username, displayName *string) (UserSummary, error)
	// SetUsernameFrozen locks or unlocks self-service renames.
	SetUsernameFrozen(ctx context.Context, userID string, frozen bool) (UserSummary, error)
	// ClearUserProfile empties the pronouns and/or bio. It can only clear:
	// there is no admin path that writes either field.
	ClearUserProfile(ctx context.Context, userID string, pronouns, bio bool) (UserSummary, error)
	// ListUserTokens lists an account's personal tokens, never their secrets.
	ListUserTokens(ctx context.Context, userID string) ([]*authv1.PersonalToken, error)
	// RevokeUserToken revokes one of an account's personal tokens.
	RevokeUserToken(ctx context.Context, userID, tokenID string) error
	// TransferOwnership hands the server to another active admin; fromID
	// must be the owner.
	TransferOwnership(ctx context.Context, fromID, toID string) (UserSummary, error)
}

type Service struct {
	CreationModel  string
	CreationOpenAI func() (model string, ready bool)
	q              *dbgen.Queries
	// pool is for the Database panel's pool stats and ping; every query
	// goes through q.
	pool      *pgxpool.Pool
	users     UserAdmin
	publicURL func() string
	env       ReachabilityEnv
	tailscale TailscaleController
	tunnel    CloudflareTunnelController
	livekit   LiveKitReporter
	// loginEnv is the STOOP_OIDC_* fallback for login providers; a saved
	// list overrides it (providers.go).
	loginEnv []LoginProvider
	// passwordEnv is the STOOP_PASSWORD_SIGN_IN fallback (password_sign_in.go).
	passwordEnv string
	// smtpEnv is STOOP_SMTP_*, the seed for the smtp row (email.go).
	smtpEnv SMTP
	// envSet reports whether a variable is set rather than defaulted, for
	// EnvDrift.
	envSet func(name string) bool
	// instanceNameEnv is the STOOP_INSTANCE_NAME fallback, set from Seed's
	// Defaults. Empty unless the operator configured it (instance_name.go).
	instanceNameEnv string
	// sessionDaysEnv is STOOP_SESSION_LIFETIME_DAYS (session_lifetime.go).
	sessionDaysEnv int
	// linkPreviewsEnv is STOOP_LINK_PREVIEWS and linkPreviewHTMLEnv is
	// STOOP_LINK_PREVIEW_HTML_MB (link_preview.go).
	linkPreviewsEnv    bool
	linkPreviewHTMLEnv int
	// linkPreviewProxyEnv is STOOP_LINK_PREVIEW_PROXY (link_preview.go).
	linkPreviewProxyEnv string
	// retention counts what the retention settings would delete, for
	// PreviewRetention (retention.go).
	retention RetentionCounter
	// webhooksEnv is STOOP_WEBHOOKS, the floor under the webhook settings.
	webhooksEnv bool
	// defaultMaxUpload is the files module's per-file cap for an operator
	// who set none, wired in internal/app. The status reports it then
	// (storage_limits.go); it bounds nothing.
	defaultMaxUpload int64
	// uploadPartBytes is the files module's part size for a chunked
	// upload, wired in internal/app; 0 when there is none.
	uploadPartBytes int64
	build           BuildInfo
	// updates is the release index (update.go); nil when the check is off.
	updates UpdateChecker
	// health is the Diagnostics tab's check list (health.go); startedAt
	// is for its uptime line.
	health    []*cachedCheck
	startedAt time.Time
	// webhookQueue is the Background work panel's view of the outgoing
	// queue (diagnostics_jobs.go).
	webhookQueue func(ctx context.Context) (QueueStats, error)
	// jobRecords is the panel's job list (diagnostics_jobs.go).
	jobRecords func(ctx context.Context) ([]diag.JobRecord, error)
	// trusted is read on every HTTP request (TrustsPeer), so it is kept
	// in memory and swapped on save rather than read from the database.
	trusted atomic.Pointer[trustedproxy.Set]
	// testEmailThrottle limits SendTestEmail per account (email_send.go).
	testEmailThrottle Throttle
}

func New(pool *pgxpool.Pool, users UserAdmin) *Service {
	return &Service{q: dbgen.New(pool), pool: pool, users: users, publicURL: func() string { return "" }}
}

// UsePublicURL supplies the address reported in the instance status. A
// function because the built-in Tailscale listener only knows its address
// once it has joined the tailnet.
func (s *Service) UsePublicURL(fn func() string) {
	if fn != nil {
		s.publicURL = fn
	}
}
