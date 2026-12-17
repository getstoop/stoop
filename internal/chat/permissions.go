package chat

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// Role is a member's space-level role. See docs/architecture/permissions.md
// for the model; this file is the whole implementation.
type Role string

const (
	RoleMember Role = "member"
	RoleAdmin  Role = "admin"
	RoleOwner  Role = "owner"
	// RoleBot is every bot's role and nobody else's: it holds what an
	// admin holds and stands where a member stands.
	RoleBot Role = "bot"
)

// holding ranks a role by the actions it holds; Bot holds what an admin
// does. Who may act on whom is standing's, never this.
func (r Role) holding() int {
	switch r {
	case RoleMember:
		return 1
	case RoleAdmin, RoleBot:
		return 2
	case RoleOwner:
		return 3
	default:
		return 0 // not a member
	}
}

// standing ranks a role by who may act on its holder: a role is acted
// on only from a higher standing, and a bot stands as a member.
func (r Role) standing() int {
	switch r {
	case RoleMember, RoleBot:
		return 1
	case RoleAdmin:
		return 2
	case RoleOwner:
		return 3
	default:
		return 0 // not a member
	}
}

// atLeast reports whether r holds everything o holds.
func (r Role) atLeast(o Role) bool { return r.holding() >= o.holding() }

// minRole is the fixed permission table: the least space role that holds
// each space action. Two exceptions live in allowed(): members get
// invites.create when the space opts in, and instance admins get
// space.delete. Reading, posting and voice are actions only so that a
// credential can withhold them. Posting in an announcement channel and
// reporting a message are asked of bots alone (mayPost, ReportMessage);
// their rows say where people already stand: admins post there, and
// anyone who reads reports.
var minRole = map[authctx.Action]Role{
	authctx.SpaceRead:                   RoleMember,
	authctx.MessagesRead:                RoleMember,
	authctx.MessagesPost:                RoleMember,
	authctx.MessagesReport:              RoleMember,
	authctx.VoiceJoin:                   RoleMember,
	authctx.InvitesCreate:               RoleAdmin,
	authctx.InvitesManage:               RoleAdmin,
	authctx.ChannelsManage:              RoleAdmin,
	authctx.MembersManage:               RoleAdmin,
	authctx.SpaceManage:                 RoleAdmin,
	authctx.MessagesNotifyEntireChannel: RoleAdmin,
	authctx.MessagesPostAnnouncements:   RoleAdmin,
	authctx.MessagesModerate:            RoleAdmin,
	authctx.SpaceTransfer:               RoleOwner,
	authctx.SpaceDelete:                 RoleOwner,
}

// actor is the caller as seen by a specific space.
type actor struct {
	// role is the effective role: the greater of the membership row's role
	// and admin if the caller is an instance admin. Empty when neither.
	role Role
	// member reports whether a space_members row exists. Instance admins
	// hold permissions without one, but aren't members until they join.
	member        bool
	instanceAdmin bool
}

// allowed is the identity gate, pure so it can be tested as a table.
func allowed(a actor, perm authctx.Action, membersCanInvite bool) bool {
	if perm == authctx.InvitesCreate && a.member && membersCanInvite {
		return true
	}
	if perm == authctx.SpaceDelete && a.instanceAdmin {
		return true
	}
	min, ok := minRole[perm]
	return ok && a.role.atLeast(min)
}

// mayPost is the announcement-channel rule, pure so it can be tested as
// a table: under the admins policy a person posts when their role is
// admin or above, and a bot when its credential carries
// messages.post_announcements (botAnnounces) and its role holds it.
func mayPost(poster actor, bot, botAnnounces bool, policy string) bool {
	switch {
	case policy != postPolicyAdmins:
		return true
	case bot:
		return botAnnounces && allowed(poster, authctx.MessagesPostAnnouncements, false)
	default:
		return poster.role.atLeast(RoleAdmin)
	}
}

// requirePostPolicy refuses a post in an announcement channel from a
// person below admin, and from a bot whose credential does not carry
// messages.post_announcements there. A person's credential was already
// checked for messages.post, so an admin's token that grants just that
// still posts. Every path that posts in a channel asks this, and every
// other path that puts a row in one asks requireBotPostPolicy.
func (s *Service) requirePostPolicy(ctx context.Context, channel dbgen.Channel) error {
	if isDM(channel) || channel.PostPolicy != postPolicyAdmins {
		return nil
	}
	a, err := s.actorFor(ctx, *channel.SpaceID)
	if err != nil {
		return err
	}
	id, _ := authctx.From(ctx)
	bot := id.Kind == authctx.KindBot
	announces := bot && authctx.CoversSpace(ctx, authctx.MessagesPostAnnouncements, *channel.SpaceID)
	if mayPost(a, bot, announces, channel.PostPolicy) {
		return nil
	}
	if bot && !announces {
		return connect.NewError(connect.CodePermissionDenied, authctx.Refusal(ctx, authctx.MessagesPostAnnouncements))
	}
	return connect.NewError(connect.CodePermissionDenied,
		fmt.Errorf("#%s is an announcement channel; only admins can post", channel.Name))
}

// requireBotPostPolicy holds a bot, and only a bot, to the announcement
// rule on a path that puts a row in a channel without being a post a
// person is held to it for: closing a poll, cancelling an event and
// pinning. Its credential must carry messages.post (asked here) as well
// as messages.post_announcements (requirePostPolicy) there, as for a
// post. A person does these
// as before. A channel change asks botAnnounceRefusal under its lock
// (updateChannel).
func (s *Service) requireBotPostPolicy(ctx context.Context, channel dbgen.Channel) error {
	if !callerIsBot(ctx) || isDM(channel) || channel.PostPolicy != postPolicyAdmins {
		return nil
	}
	if err := requireChannelAction(ctx, channel, authctx.MessagesPost, authctx.DMsPost); err != nil {
		return err
	}
	return s.requirePostPolicy(ctx, channel)
}

// requireBotPostPolicyHeld is requireBotPostPolicy's decision again,
// for a caller that holds the channel's lock: the policy as it reads
// under the lock, so a channel made an announcement channel while the
// request waited for it is judged as one. The Bot role holds both
// actions, so the credential is all it asks. A person is not asked.
func requireBotPostPolicyHeld(ctx context.Context, qtx *dbgen.Queries, channelID string) error {
	if !callerIsBot(ctx) {
		return nil
	}
	channel, err := qtx.GetChannel(ctx, channelID)
	if err != nil {
		return apierr.NotFoundOr(err, "channel")
	}
	if channel.PostPolicy != postPolicyAdmins {
		return nil
	}
	return botAnnounceRefusal(ctx, channel)
}

// botAnnounceRefusal is what a bot's credential lacks to put a row in an
// announcement channel, read from the credential alone: messages.post,
// then messages.post_announcements. Nil when it lacks neither. Its role,
// Bot, holds both.
func botAnnounceRefusal(ctx context.Context, channel dbgen.Channel) error {
	for _, action := range []authctx.Action{authctx.MessagesPost, authctx.MessagesPostAnnouncements} {
		if !authctx.CoversSpace(ctx, action, spaceOf(channel)) {
			return connect.NewError(connect.CodePermissionDenied, authctx.Refusal(ctx, action))
		}
	}
	return nil
}

func callerIsBot(ctx context.Context) bool {
	id, _ := authctx.From(ctx)
	return id.Kind == authctx.KindBot
}

// actorFor describes the caller's standing in a space.
func (s *Service) actorFor(ctx context.Context, spaceID string) (actor, error) {
	return s.actorForUser(ctx, spaceID, authctx.UserID(ctx), authctx.IsAdmin(ctx))
}

// actorForUser describes any user's standing in a space; instanceAdmin
// must be supplied by the caller (from the identity, or the directory).
// This is the one place instance admins inherit admin in a space.
func (s *Service) actorForUser(ctx context.Context, spaceID, userID string, instanceAdmin bool) (actor, error) {
	a := actor{instanceAdmin: instanceAdmin}
	role, err := s.q.GetSpaceMemberRole(ctx, dbgen.GetSpaceMemberRoleParams{
		SpaceID: spaceID, UserID: userID,
	})
	switch {
	case err == nil:
		a.member = true
		a.role = Role(role)
	case !errors.Is(err, pgx.ErrNoRows):
		return a, fmt.Errorf("look up member role: %w", err)
	}
	if a.instanceAdmin && !a.role.atLeast(RoleAdmin) {
		a.role = RoleAdmin
	}
	return a, nil
}

// requirePermission is the single enforcement point for actions on a space.
// The credential is checked first, before anything is read; non-members
// (other than instance admins) are refused before the role is considered.
func (s *Service) requirePermission(ctx context.Context, spaceID string, perm authctx.Action) error {
	if !authctx.CoversSpace(ctx, perm, spaceID) {
		return connect.NewError(connect.CodePermissionDenied, authctx.Refusal(ctx, perm))
	}
	a, err := s.actorFor(ctx, spaceID)
	if err != nil {
		return err
	}
	if !a.member && !a.instanceAdmin {
		return connect.NewError(connect.CodePermissionDenied,
			errors.New("not a member of this space"))
	}

	// Only members below admin need the space's opt-in flag consulted.
	membersCanInvite := false
	if perm == authctx.InvitesCreate && a.member && !a.role.atLeast(RoleAdmin) {
		space, err := s.q.GetSpace(ctx, spaceID)
		if err != nil {
			return apierr.NotFoundOr(err, "space")
		}
		membersCanInvite = space.MembersCanInvite
	}

	if !allowed(a, perm, membersCanInvite) {
		return connect.NewError(connect.CodePermissionDenied,
			fmt.Errorf("you don't have permission to %s", perm.Describe()))
	}
	return nil
}

// MayReadSpace reports whether the caller in ctx may read a space's
// messages. Exposed for the files module's download check.
func (s *Service) MayReadSpace(ctx context.Context, spaceID string) (bool, error) {
	err := s.requirePermission(ctx, spaceID, authctx.MessagesRead)
	var cerr *connect.Error
	switch {
	case err == nil:
		return true, nil
	case errors.As(err, &cerr) && cerr.Code() == connect.CodePermissionDenied:
		return false, nil
	default:
		return false, err
	}
}

// AdminOfAnySpace reports whether the user owns or administers at least
// one space; a bot never does. An instance admin's inherited admin is
// not a membership row, so it does not count here.
func (s *Service) AdminOfAnySpace(ctx context.Context, userID string) (bool, error) {
	return s.q.AdminOfAnySpace(ctx, userID)
}

// requireChannelAction is the credential gate for acting in a channel: a
// space action in a space channel, a DM action in a direct message.
// Membership is checked separately.
func requireChannelAction(ctx context.Context, channel dbgen.Channel, inSpace, inDM authctx.Action) error {
	a := inSpace
	if isDM(channel) {
		a = inDM
	}
	if !authctx.CoversSpace(ctx, a, spaceOf(channel)) {
		return connect.NewError(connect.CodePermissionDenied, authctx.Refusal(ctx, a))
	}
	return nil
}

// fromSession reports whether ctx's credential is a sign-in session: the
// app, where a person reads and decides. A token, a personal one or a
// bot's, acts for them with nobody looking.
func fromSession(ctx context.Context) bool {
	id, _ := authctx.From(ctx)
	return id.Credential.Kind == authctx.CredentialSession
}

// refuseToken keeps from every token what only the app does: leaving a
// space, and reading, which moves a read marker or marks activity read
// (docs/architecture/identity.md → Personal tokens, messaging.md → Reads
// and unreads). reason says which, as "… needs the app, not a token".
func refuseToken(ctx context.Context, reason string) error {
	if !fromSession(ctx) {
		return connect.NewError(connect.CodePermissionDenied, errors.New(reason))
	}
	return nil
}

// refuseBot keeps from a bot what the Bot role holds and a bot token may
// carry but a bot never does: changing a member's role (SetMemberRole),
// adding someone to a space (AddMember), unbanning (UnbanMember), and
// changing who is in a private channel (AddChannelMembers,
// RemoveChannelMember). JoinSpace refuses every bot credential as a
// bounded one instead. Where a bot is, is a server admin's to set from
// Integrations. What no bot credential carries is the gate's to refuse
// (internal/app/procedures.go, authctx.Action.GrantableTo).
func refuseBot(ctx context.Context, reason string) error {
	if id, _ := authctx.From(ctx); id.Kind == authctx.KindBot {
		return connect.NewError(connect.CodePermissionDenied, errors.New(reason))
	}
	return nil
}

// memberActor is a member whose membership role is already known, with the
// admin an instance admin inherits.
func memberActor(role Role, instanceAdmin bool) actor {
	a := actor{role: role, member: true, instanceAdmin: instanceAdmin}
	if instanceAdmin && !a.role.atLeast(RoleAdmin) {
		a.role = RoleAdmin
	}
	return a
}

// spacePermissions is every space action the viewer holds in a space and
// cred covers there: Space.my_permissions.
func spacePermissions(viewer actor, space dbgen.Space, cred authctx.Credential) []authctx.Action {
	if !viewer.member && !viewer.instanceAdmin {
		return nil
	}
	var out []authctx.Action
	for _, a := range authctx.AllActions() {
		if _, isSpaceAction := minRole[a]; isSpaceAction &&
			allowed(viewer, a, space.MembersCanInvite) && cred.Covers(a) && cred.Reaches(space.ID) {
			out = append(out, a)
		}
	}
	return out
}

func callerCredential(ctx context.Context) authctx.Credential {
	id, _ := authctx.From(ctx)
	return id.Credential
}

// isInstanceAdmin asks the directory about another user. A failed lookup
// reads as false, which can only withhold.
func (s *Service) isInstanceAdmin(ctx context.Context, userID string) bool {
	user, _, err := s.lookupUser(ctx, userID)
	return err == nil && user.InstanceAdmin
}

// grantableRole validates the role an actor may give a member: member or
// admin, never above the actor's own effective role.
func grantableRole(a actor, requested Role) error {
	switch requested {
	case RoleMember, RoleAdmin:
	case RoleOwner:
		return connect.NewError(connect.CodeInvalidArgument,
			errors.New("ownership can't be granted by invite; transfer it instead"))
	case RoleBot:
		return connect.NewError(connect.CodeInvalidArgument,
			errors.New("the Bot role belongs to bots and can't be given"))
	default:
		return connect.NewError(connect.CodeInvalidArgument,
			fmt.Errorf("unknown role %q", requested))
	}
	if !a.role.atLeast(requested) {
		return connect.NewError(connect.CodePermissionDenied,
			fmt.Errorf("you can't invite people as %s: that's above your own role", requested))
	}
	return nil
}

// capRole is the role a stale admin invite confers: admin while its
// creator is still an admin or the owner, member otherwise. A bot's
// invite joins people as a member.
func capRole(a actor, granted Role) Role {
	if granted == RoleAdmin && a.role != RoleBot && a.role.atLeast(RoleAdmin) {
		return RoleAdmin
	}
	return RoleMember
}

func toProtoRole(r Role) chatv1.SpaceRole {
	switch r {
	case RoleOwner:
		return chatv1.SpaceRole_SPACE_ROLE_OWNER
	case RoleAdmin:
		return chatv1.SpaceRole_SPACE_ROLE_ADMIN
	case RoleMember:
		return chatv1.SpaceRole_SPACE_ROLE_MEMBER
	case RoleBot:
		return chatv1.SpaceRole_SPACE_ROLE_BOT
	default:
		return chatv1.SpaceRole_SPACE_ROLE_UNSPECIFIED
	}
}

// roleFromProto maps a request role; UNSPECIFIED means member.
func roleFromProto(r chatv1.SpaceRole) Role {
	switch r {
	case chatv1.SpaceRole_SPACE_ROLE_OWNER:
		return RoleOwner
	case chatv1.SpaceRole_SPACE_ROLE_ADMIN:
		return RoleAdmin
	case chatv1.SpaceRole_SPACE_ROLE_MEMBER, chatv1.SpaceRole_SPACE_ROLE_UNSPECIFIED:
		return RoleMember
	case chatv1.SpaceRole_SPACE_ROLE_BOT:
		return RoleBot
	default:
		return Role(r.String())
	}
}

// canActOn reports whether an actor may change or remove a member holding
// targetRole: never the owner; a bot only on members, never an admin,
// another bot, or a member who is an instance admin and so holds admin
// here (targetInstanceAdmin, read for a bot actor alone); the owner and
// instance admins on anyone else; everyone else only on those who stand
// strictly below them, where a bot stands as a member.
func canActOn(acting actor, targetRole Role, targetInstanceAdmin bool) bool {
	if targetRole == RoleOwner {
		return false
	}
	if acting.role == RoleBot {
		return targetRole == RoleMember && !targetInstanceAdmin
	}
	if acting.role == RoleOwner || acting.instanceAdmin {
		return true
	}
	return acting.role.standing() > targetRole.standing()
}

// mayActOn is canActOn for a member row. The directory is asked whether
// the target is an instance admin only when the answer can matter: a bot
// acting on a member row. A lookup that fails refuses.
func (s *Service) mayActOn(ctx context.Context, acting actor, target dbgen.SpaceMember) (bool, error) {
	targetInstanceAdmin := false
	if acting.role == RoleBot && Role(target.Role) == RoleMember {
		user, found, err := s.lookupUser(ctx, target.UserID)
		if err != nil {
			return false, fmt.Errorf("look up member: %w", err)
		}
		targetInstanceAdmin = !found || user.InstanceAdmin
	}
	return canActOn(acting, Role(target.Role), targetInstanceAdmin), nil
}
