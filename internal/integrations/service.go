// Package integrations owns what the server talks to: incoming and
// outgoing webhooks, the delivery log, and the admin surface for bots
// and the credentials that authenticate as them. Design and reasoning:
// docs/architecture/integrations.md.
package integrations

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/netguard"
	"github.com/getstoop/stoop/internal/ratelimit"
)

// PostRequest is one message an incoming hook posts.
type PostRequest struct {
	ChannelID string
	Content   string
}

// Poster is integrations' port onto chat: post with the identity and
// credential already on ctx, through the same path every client uses.
type Poster interface {
	// Post returns the new message's id.
	Post(ctx context.Context, req PostRequest) (string, error)
}

// SpaceAccess is integrations' port onto chat for the facts a hook needs
// about its space and for placing a bot in it.
type SpaceAccess interface {
	// ChannelSpace returns the channel's space id, or a Connect NotFound.
	ChannelSpace(ctx context.Context, channelID string) (string, error)
	SpaceName(ctx context.Context, spaceID string) (string, error)
	AddBotMember(ctx context.Context, spaceID, userID string) error
	// AddBotToChannel puts a bot already in the space into a private
	// channel the caller in ctx is in, and reports whether this call put
	// it there; a public channel needs nothing.
	AddBotToChannel(ctx context.Context, channelID, userID string) (added bool, err error)
	// RemoveBotFromChannel undoes AddBotToChannel.
	RemoveBotFromChannel(ctx context.Context, channelID, userID string) error
	// RemoveBotMember takes the bot out of the space as a kick would.
	RemoveBotMember(ctx context.Context, spaceID, userID string) error
	// ListSpaceIDs is the spaces the user is a member of.
	ListSpaceIDs(ctx context.Context, userID string) ([]string, error)
	IsSpaceMember(ctx context.Context, userID, spaceID string) (bool, error)
	// MemberSince is when the user joined the space, and false when they
	// are not in it: which membership a bot token is minted under.
	MemberSince(ctx context.Context, userID, spaceID string) (time.Time, bool, error)
	// HeldSpaceActions is every space action the caller's identity in ctx
	// holds in the space, whatever its credential carries: the cap on
	// what it may give a bot's token there.
	HeldSpaceActions(ctx context.Context, spaceID string) ([]authctx.Action, error)
	// Member is a space member as chat renders it, for member.joined.
	Member(ctx context.Context, spaceID, userID string) (*chatv1.Member, error)
}

// Bot is a bot account as auth reports it.
type Bot struct {
	ID            string
	Username      string
	DisplayName   string
	AvatarFileID  string
	Bio           string
	CreatedAt     time.Time
	DeactivatedAt *time.Time
	// CreatedBy is the server admin who made the bot.
	CreatedBy string
	// Stopped: not deactivated, and not running because its creator is
	// deactivated.
	Stopped bool
}

// Runs is whether the bot may act: it is neither deactivated nor stopped.
func (b Bot) Runs() bool { return b.DeactivatedAt == nil && !b.Stopped }

// Person is an account as a "created by" line needs it.
type Person struct {
	ID           string
	Username     string
	DisplayName  string
	AvatarFileID string
	Kind         authctx.IdentityKind
	Deleted      bool
}

// Credential is a bot token or hook token, never its secret.
type Credential struct {
	ID         string
	HolderID   string
	Kind       authctx.CredentialKind
	Name       string
	Grants     []authctx.Action
	SpaceIDs   []string
	ChannelIDs []string
	Hint       string
	CreatedAt  time.Time
	LastUsedAt *time.Time
	// CreatedBy is who minted it; "" when unknown.
	CreatedBy string
}

// MintRequest describes a credential to mint for a bot. A hook is bounded
// to ChannelID, a token to SpaceID and the membership that began at
// MemberSince.
type MintRequest struct {
	HolderID    string
	Kind        authctx.CredentialKind
	Name        string
	Grants      []authctx.Action
	ChannelID   string
	SpaceID     string
	MemberSince time.Time
	CreatedBy   string
}

// BotIdentities is integrations' port onto auth, which keeps owning
// users and credentials. Authorisation is integrations' job.
type BotIdentities interface {
	// CreateBot records createdBy as the bot's creator, who must be an
	// active server admin.
	CreateBot(ctx context.Context, username, displayName, createdBy string) (Bot, error)
	GetBot(ctx context.Context, id string) (Bot, error)
	ListBots(ctx context.Context) ([]Bot, error)
	// UpdateBot changes what is set; a nil field is left alone.
	UpdateBot(ctx context.Context, id string, username, displayName, bio *string) (Bot, error)
	// DeactivateBot revokes everything the bot holds, for good. Besides
	// it, only the bot's creator being deleted or demoted deactivates one.
	DeactivateBot(ctx context.Context, id string) error
	// MintCredential returns the credential and its secret, shown once.
	MintCredential(ctx context.Context, req MintRequest) (Credential, string, error)
	// ChangeCredentialGrants adds and removes actions on a credential's
	// grant in one write, leaving the rest as it is.
	ChangeCredentialGrants(ctx context.Context, id string, add, remove []authctx.Action) error
	RevokeCredential(ctx context.Context, id string) error
	// DeleteDeadTokens deletes the bot's tokens whose membership ended;
	// a token of a membership it holds now is never touched.
	DeleteDeadTokens(ctx context.Context, botID string) error
	// SweepDeadTokens is DeleteDeadTokens for every bot, and reports how
	// many it deleted.
	SweepDeadTokens(ctx context.Context) (int, error)
	// Credentials lists by id, or with no ids every bot credential of the
	// holders (of every bot when both are empty).
	Credentials(ctx context.Context, holderIDs, ids []string) ([]Credential, error)
	// People looks accounts up by id, for creators; an unknown id is
	// left out of the map.
	People(ctx context.Context, ids []string) (map[string]Person, error)
	// VerifyHookToken resolves an incoming_hook token to its bot's
	// identity, or fails for any other kind.
	VerifyHookToken(ctx context.Context, token string) (authctx.Identity, error)
}

// Policy is integrations' port onto instance settings.
type Policy interface {
	WebhooksIncoming(ctx context.Context) (bool, error)
	WebhooksOutgoing(ctx context.Context) (bool, error)
	WebhooksAllowPrivateTargets(ctx context.Context) (bool, error)
	PublicURL(ctx context.Context) (string, error)
}

// JobStatus is what the port reports about a delivery's job.
type JobStatus struct {
	// Discarded is set once the job ended without succeeding.
	Discarded bool
	// Error is the latest attempt's error.
	Error string
}

// Jobs is integrations' port onto the job queue, wired in internal/app.
// The module enqueues only the kinds it performs; a hook's id is a
// delivery's lane and a space's id a fan-out's.
type Jobs interface {
	EnqueueInLane(ctx context.Context, kind string, args any, lane string, sequence int64) (string, error)
	// EnqueueInLaneTx enqueues inside tx, so the job commits with it.
	EnqueueInLaneTx(ctx context.Context, tx pgx.Tx, kind string, args any, lane string, sequence int64) (string, error)
	// DiscardLane drops the lane's queued jobs with reason as their error.
	DiscardLane(ctx context.Context, lane, reason string) (int64, error)
	// JobStatuses reads the jobs with these ids; a job that is gone is
	// left out of the map.
	JobStatuses(ctx context.Context, ids []string) (map[string]JobStatus, error)
}

// Service is the integrations module.
type Service struct {
	pool      *pgxpool.Pool
	q         *dbgen.Queries
	bus       events.Bus
	log       *slog.Logger
	poster    Poster
	spaces    SpaceAccess
	bots      BotIdentities
	policy    Policy
	jobs      Jobs
	hookLimit *ratelimit.Limiter

	subs   subscriber
	egress egress
	now    func() time.Time
}

// egress holds one guarded transport per policy state.
type egress struct {
	public, private *http.Transport
}

func New(pool *pgxpool.Pool, bus events.Bus, log *slog.Logger) *Service {
	return &Service{
		pool: pool, q: dbgen.New(pool), bus: bus, log: log, now: time.Now, policy: offPolicy{},
		egress: egress{
			public:  netguard.Policy{}.Transport(),
			private: netguard.Policy{AllowPrivate: true}.Transport(),
		},
	}
}

// UsePoster wires chat. Without it incoming hooks refuse every post.
func (s *Service) UsePoster(p Poster) { s.poster = p }

// UseSpaceAccess wires chat. Without it no hook or bot can be created.
func (s *Service) UseSpaceAccess(a SpaceAccess) { s.spaces = a }

// UseBotIdentities wires auth. Without it no bot or credential can be
// created and every hook token is unknown.
func (s *Service) UseBotIdentities(b BotIdentities) { s.bots = b }

// UsePolicy wires instance. Without it both directions are off.
func (s *Service) UsePolicy(policy Policy) {
	if policy == nil {
		policy = offPolicy{}
	}
	s.policy = policy
}

// offPolicy is the policy before UsePolicy: both directions off, no
// private targets, no public URL.
type offPolicy struct{}

func (offPolicy) WebhooksIncoming(context.Context) (bool, error)            { return false, nil }
func (offPolicy) WebhooksOutgoing(context.Context) (bool, error)            { return false, nil }
func (offPolicy) WebhooksAllowPrivateTargets(context.Context) (bool, error) { return false, nil }
func (offPolicy) PublicURL(context.Context) (string, error)                 { return "", nil }

// UseJobs wires the job queue. Without it outgoing hooks deliver nothing.
func (s *Service) UseJobs(jobs Jobs) { s.jobs = jobs }

// UseHookThrottle limits posts per hook credential. Nil means no limit.
func (s *Service) UseHookThrottle(l *ratelimit.Limiter) { s.hookLimit = l }

// requireManage is the identity gate for configuring integrations.
func requireManage(ctx context.Context) error {
	return apierr.RequireAction(ctx, authctx.InstanceIntegrationsManage)
}

// requireManageWired is the gate most management RPCs open with: the
// grant first, so a caller without it learns nothing about the wiring.
func (s *Service) requireManageWired(ctx context.Context) error {
	if err := requireManage(ctx); err != nil {
		return err
	}
	return s.ready()
}

func (s *Service) ready() error {
	if s.bots == nil || s.spaces == nil {
		return connect.NewError(connect.CodeUnavailable, errors.New("integrations are not wired"))
	}
	return nil
}
