package chat

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/accesswire"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
	"github.com/getstoop/stoop/internal/text"
)

func (s *Service) CreateSpace(ctx context.Context, req *connect.Request[chatv1.CreateSpaceRequest]) (*connect.Response[chatv1.CreateSpaceResponse], error) {
	userID := authctx.UserID(ctx)
	if !authctx.Allows(ctx, authctx.SpacesCreate) && s.policy != nil {
		if err := s.requireSpaceAdminCreator(ctx, userID); err != nil {
			return nil, err
		}
	}
	name, ok := cleanSpaceName(req.Msg.Name)
	if !ok {
		return nil, apierr.Field(connect.CodeInvalidArgument, "name", errSpaceName)
	}

	var space dbgen.Space
	var channel dbgen.Channel
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		var err error
		space, err = qtx.CreateSpace(ctx, dbgen.CreateSpaceParams{
			ID: rowid.New(), Name: name, OwnerID: userID,
		})
		if err != nil {
			return fmt.Errorf("create space: %w", err)
		}
		if err := qtx.CreateSpaceMember(ctx, dbgen.CreateSpaceMemberParams{
			SpaceID: space.ID, UserID: userID, Role: string(RoleOwner),
		}); err != nil {
			return fmt.Errorf("add owner as member: %w", err)
		}
		channel, err = qtx.CreateChannel(ctx, dbgen.CreateChannelParams{
			ID: rowid.New(), SpaceID: space.ID, Name: defaultChannelName,
			Kind: int16(chatv1.ChannelKind_CHANNEL_KIND_TEXT), Position: 0,
			PostPolicy: postPolicyEveryone,
		})
		if err != nil {
			return fmt.Errorf("create default channel: %w", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	return connect.NewResponse(&chatv1.CreateSpaceResponse{
		Space:          toProtoSpace(space, memberActor(RoleOwner, authctx.IsAdmin(ctx)), callerCredential(ctx)),
		DefaultChannel: toProtoChannel(channel),
	}), nil
}

// requireSpaceAdminCreator lets someone who is not an instance admin
// create a space only when the instance opens creation to space admins
// and they own or administer one.
func (s *Service) requireSpaceAdminCreator(ctx context.Context, userID string) error {
	open, err := s.policy.SpaceAdminsMayCreateSpaces(ctx)
	if err != nil {
		return fmt.Errorf("check space creation policy: %w", err)
	}
	if open {
		admin, err := s.AdminOfAnySpace(ctx, userID)
		if err != nil {
			return fmt.Errorf("check space roles: %w", err)
		}
		if admin {
			return nil
		}
	}
	return connect.NewError(connect.CodePermissionDenied, errSpaceCreation)
}

func (s *Service) ListSpaces(ctx context.Context, req *connect.Request[chatv1.ListSpacesRequest]) (*connect.Response[chatv1.ListSpacesResponse], error) {
	if req.Msg.All {
		return s.listAllSpaces(ctx)
	}
	userID := authctx.UserID(ctx)
	rows, err := s.q.ListSpacesByUser(ctx, dbgen.ListSpacesByUserParams{
		UserID: userID, WithVoice: s.voiceAvailable(),
	})
	if err != nil {
		return nil, fmt.Errorf("list spaces: %w", err)
	}
	alerts, err := s.countAlerts(ctx, userID, nil)
	if err != nil {
		return nil, err
	}
	cred := callerCredential(ctx)
	spaces := make([]*chatv1.Space, 0, len(rows))
	for _, r := range rows {
		// A bounded credential lists only the spaces it reaches.
		if !cred.Reaches(r.Space.ID) {
			continue
		}
		space := toProtoSpace(r.Space, memberActor(Role(r.MyRole), authctx.IsAdmin(ctx)), cred)
		space.HasUnread = r.HasUnread
		space.AlertCount = alerts.bySpace[r.Space.ID]
		space.Muted = r.Muted
		spaces = append(spaces, space)
	}
	if err := s.fillOpenReportCounts(ctx, userID, spaces...); err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.ListSpacesResponse{Spaces: spaces}), nil
}

// listAllSpaces is every space on the server, for whoever may join any
// of them: the standing they'd have on arrival, with no unread or mute
// state, since they may not be in it.
func (s *Service) listAllSpaces(ctx context.Context) (*connect.Response[chatv1.ListSpacesResponse], error) {
	if !authctx.Allows(ctx, authctx.SpacesJoinAny) {
		return nil, connect.NewError(connect.CodePermissionDenied, authctx.Uncovered(authctx.SpacesJoinAny))
	}
	rows, err := s.q.ListAllSpaces(ctx)
	if err != nil {
		return nil, fmt.Errorf("list spaces: %w", err)
	}
	cred := callerCredential(ctx)
	spaces := make([]*chatv1.Space, 0, len(rows))
	for _, space := range rows {
		a, err := s.actorFor(ctx, space.ID)
		if err != nil {
			return nil, err
		}
		spaces = append(spaces, toProtoSpace(space, a, cred))
	}
	// A server admin moderates every space, joined or not, and this is
	// the one list that shows them the ones they have not joined.
	if err := s.fillOpenReportCounts(ctx, authctx.UserID(ctx), spaces...); err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.ListSpacesResponse{Spaces: spaces}), nil
}

// ListAllSpaces is the server admin's Spaces page (permissions.md →
// Instance user type). It reports membership rather than a role, since an
// instance admin's inherited admin would read as membership. instance.read
// is an instance action, so a bounded credential fails the check below.
func (s *Service) ListAllSpaces(ctx context.Context, _ *connect.Request[chatv1.ListAllSpacesRequest]) (*connect.Response[chatv1.ListAllSpacesResponse], error) {
	if !authctx.Allows(ctx, authctx.InstanceRead) {
		return nil, connect.NewError(connect.CodePermissionDenied, authctx.Uncovered(authctx.InstanceRead))
	}
	rows, err := s.q.ListAllSpacesForAdmin(ctx, authctx.UserID(ctx))
	if err != nil {
		return nil, fmt.Errorf("list spaces: %w", err)
	}
	ownerIDs := make([]string, len(rows))
	for i, r := range rows {
		ownerIDs[i] = r.Space.OwnerID
	}
	owners, err := s.usersByID(ctx, ownerIDs)
	if err != nil {
		return nil, fmt.Errorf("resolve owners: %w", err)
	}
	pairs, err := s.q.ListAllSpaceMemberIDs(ctx)
	if err != nil {
		return nil, fmt.Errorf("list memberships: %w", err)
	}
	memberships := make([]membership, len(pairs))
	for i, pair := range pairs {
		memberships[i] = membership{in: pair.SpaceID, userID: pair.UserID}
	}
	counts, err := s.listedCounts(ctx, memberships)
	if err != nil {
		return nil, err
	}
	spaces := make([]*chatv1.SpaceSummary, len(rows))
	for i, row := range rows {
		spaces[i] = toProtoSpaceSummary(row, owners[row.Space.OwnerID], counts[row.Space.ID])
	}
	return connect.NewResponse(&chatv1.ListAllSpacesResponse{Spaces: spaces}), nil
}

// toProtoSpaceSummary renders one admin row. An owner the directory does
// not know about leaves the names empty rather than failing the list.
func toProtoSpaceSummary(row dbgen.ListAllSpacesForAdminRow, owner UserRecord, members int) *chatv1.SpaceSummary {
	summary := &chatv1.SpaceSummary{
		Id: row.Space.ID, Name: row.Space.Name, Description: row.Space.Description,
		OwnerId: row.Space.OwnerID, OwnerUsername: owner.Username,
		OwnerDisplayName: owner.DisplayName, OwnerDeleted: owner.Deleted,
		MemberCount:    uint32(members), //nolint:gosec // a count of rows
		CreatedAt:      timestamppb.New(row.Space.CreatedAt),
		ViewerIsMember: row.ViewerIsMember,
	}
	if row.Space.IconFileID != nil {
		summary.IconFileId = *row.Space.IconFileID
	}
	return summary
}

func (s *Service) GetSpace(ctx context.Context, req *connect.Request[chatv1.GetSpaceRequest]) (*connect.Response[chatv1.GetSpaceResponse], error) {
	if err := s.requireSpaceMember(ctx, req.Msg.SpaceId); err != nil {
		return nil, err
	}
	a, err := s.actorFor(ctx, req.Msg.SpaceId)
	if err != nil {
		return nil, err
	}
	space, err := s.q.GetSpace(ctx, req.Msg.SpaceId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "space")
	}
	out := toProtoSpace(space, a, callerCredential(ctx))
	// The caller's own mute, as ListSpaces says it: a screen that asks
	// for one space (a channel's header) reads it from here.
	out.Muted, err = s.q.SpaceMutedBy(ctx, dbgen.SpaceMutedByParams{UserID: authctx.UserID(ctx), SpaceID: space.ID})
	if err != nil {
		return nil, fmt.Errorf("space mute: %w", err)
	}
	if err := s.fillOpenReportCounts(ctx, authctx.UserID(ctx), out); err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.GetSpaceResponse{Space: out}), nil
}

// publishSpaceJoined tells the joiner's live connections about their new
// space; the gateway also uses it to subscribe them to the space's events.
func (s *Service) publishSpaceJoined(userID string, space dbgen.Space, viewer actor) {
	s.bus.Publish(events.UserTopic(userID), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_SpaceJoined{
			SpaceJoined: &realtimev1.SpaceJoined{Space: toProtoSpace(space, viewer, authctx.Credential{})},
		},
	}))
	// Existing members learn about the newcomer on the space topic.
	s.bus.Publish(events.SpaceTopic(space.ID), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MemberJoined{
			MemberJoined: &realtimev1.MemberJoined{SpaceId: space.ID, UserId: userID},
		},
	}))
}

const (
	maxSpaceName = 50
	// A description has to survive a tooltip and a 244 px sidebar row.
	maxSpaceDescription = 200
	maxSpaceWelcome     = 4000
)

// errSpaceCreation is the refusal under either choice of who may create
// spaces.
var errSpaceCreation = errors.New("you don't have permission to create spaces on this server")

var errSpaceName = fmt.Errorf(
	"a space name needs a letter, number or symbol, and is at most %d characters",
	maxSpaceName)

// cleanSpaceName is the rule for a new name or a rename; see
// docs/architecture/messaging.md → Space names.
func cleanSpaceName(name string) (string, bool) {
	name = text.OneLine(name)
	if utf8.RuneCountInString(name) > maxSpaceName {
		return "", false
	}
	visible := false
	for _, r := range name {
		if unicode.IsControl(r) {
			return "", false
		}
		if unicode.IsLetter(r) || unicode.IsNumber(r) || unicode.IsPunct(r) || unicode.IsSymbol(r) {
			visible = true
		}
	}
	return name, visible
}

// toProtoSpace renders a space for one viewer holding cred. A broadcast
// passes actor{} and carries no role or permissions. The actions asked
// of bots alone are named only to a bot: nobody asks them of a person.
func toProtoSpace(s dbgen.Space, viewer actor, cred authctx.Credential) *chatv1.Space {
	held := spacePermissions(viewer, s, cred)
	if viewer.role != RoleBot {
		held = slices.DeleteFunc(held, authctx.Action.BotOnly)
	}
	space := &chatv1.Space{
		Id: s.ID, Name: s.Name, OwnerId: s.OwnerID, CreatedAt: timestamppb.New(s.CreatedAt),
		MyRole: toProtoRole(viewer.role), MembersCanInvite: s.MembersCanInvite,
		VoiceEnabled: s.VoiceEnabled, WelcomeNewMembers: s.WelcomeNewMembers,
		MyPermissions: accesswire.ToProto(held),
		Description:   s.Description, Welcome: s.Welcome,
	}
	if s.IconFileID != nil {
		space.IconFileId = *s.IconFileID
	}
	if s.DefaultChannelID != nil {
		space.DefaultChannelId = *s.DefaultChannelID
	}
	return space
}

// RequireManageSpace is the files module's pre-flight check before it
// processes an icon upload: the caller must hold space.manage here. The
// error is already a Connect error when it is a permission problem.
func (s *Service) RequireManageSpace(ctx context.Context, spaceID string) error {
	return s.requirePermission(ctx, spaceID, authctx.SpaceManage)
}

// SetSpaceIcon points a space at a new icon file (or clears it with "")
// and returns the file id it replaced, "" if none. Exposed for the files
// module's port, which owns the file rows and deletes the old one after
// this returns. Members hear about it as SpaceUpdated. No permission is
// checked here: files asked RequireManageSpace when the upload came in,
// and the normalise_image job that calls this carries no identity.
func (s *Service) SetSpaceIcon(ctx context.Context, spaceID, fileID string) (previous string, err error) {
	var prev *string
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		var err error
		prev, err = qtx.GetSpaceIconForUpdate(ctx, spaceID)
		if err != nil {
			return apierr.NotFoundOr(err, "space")
		}
		var next *string
		if fileID != "" {
			next = &fileID
		}
		if err := qtx.SetSpaceIcon(ctx, dbgen.SetSpaceIconParams{ID: spaceID, IconFileID: next}); err != nil {
			return fmt.Errorf("set space icon: %w", err)
		}
		if !sameID(prev, next) {
			return writeChange(ctx, qtx, spaceID, authctx.UserID(ctx), spaceChange{Summary: "updated the space icon"})
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	space, err := s.q.GetSpace(ctx, spaceID)
	if err != nil {
		return "", apierr.NotFoundOr(err, "space")
	}
	s.bus.Publish(events.SpaceTopic(space.ID), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_SpaceUpdated{
			SpaceUpdated: &realtimev1.SpaceUpdated{Space: toProtoSpace(space, actor{}, authctx.Credential{})},
		},
	}))
	if prev != nil {
		return *prev, nil
	}
	return "", nil
}

func (s *Service) UpdateSpace(ctx context.Context, req *connect.Request[chatv1.UpdateSpaceRequest]) (*connect.Response[chatv1.UpdateSpaceResponse], error) {
	if err := s.requirePermission(ctx, req.Msg.SpaceId, authctx.SpaceManage); err != nil {
		return nil, err
	}
	patch := dbgen.UpdateSpaceSettingsParams{
		ID: req.Msg.SpaceId, MembersCanInvite: req.Msg.MembersCanInvite,
		VoiceEnabled: req.Msg.VoiceEnabled, WelcomeNewMembers: req.Msg.WelcomeNewMembers,
	}
	if req.Msg.Name != nil {
		n, ok := cleanSpaceName(*req.Msg.Name)
		if !ok {
			return nil, apierr.Field(connect.CodeInvalidArgument, "name", errSpaceName)
		}
		patch.Name = &n
	}
	if req.Msg.Description != nil {
		d := text.OneLine(*req.Msg.Description)
		if utf8.RuneCountInString(d) > maxSpaceDescription {
			return nil, apierr.Field(connect.CodeInvalidArgument, "description",
				fmt.Errorf("description must be %d characters or fewer", maxSpaceDescription))
		}
		patch.Description = &d
	}
	if req.Msg.Welcome != nil {
		w := strings.TrimSpace(*req.Msg.Welcome)
		if utf8.RuneCountInString(w) > maxSpaceWelcome {
			return nil, apierr.Field(connect.CodeInvalidArgument, "welcome",
				fmt.Errorf("welcome text must be %d characters or fewer", maxSpaceWelcome))
		}
		patch.Welcome = &w
	}
	if req.Msg.DefaultChannelId != nil {
		// Present but empty means "clear it", which the column can hold
		// and COALESCE could not express; hence the separate flag.
		patch.SetDefaultChannel = true
		if id := *req.Msg.DefaultChannelId; id != "" {
			channel, err := s.q.GetChannel(ctx, id)
			if err != nil {
				return nil, apierr.NotFoundOr(err, "channel")
			}
			// A channel from another space would send arrivals somewhere
			// they may not be able to read; a voice channel would drop
			// them into a call they never asked to join.
			if spaceOf(channel) != req.Msg.SpaceId {
				return nil, apierr.Field(connect.CodeInvalidArgument, "default_channel_id",
					errors.New("that channel is not in this space"))
			}
			if channel.Kind != int16(chatv1.ChannelKind_CHANNEL_KIND_TEXT) {
				return nil, apierr.Field(connect.CodeInvalidArgument, "default_channel_id",
					errors.New("only a text channel can be the default"))
			}
			if channel.Private {
				return nil, apierr.Field(connect.CodeInvalidArgument, "default_channel_id",
					errors.New("a private channel can't be the default"))
			}
			patch.DefaultChannelID = &id
		}
	}
	var space dbgen.Space
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		before, err := qtx.LockSpaceSettings(ctx, patch.ID)
		if err != nil {
			return err
		}
		space, err = qtx.UpdateSpaceSettings(ctx, patch)
		if err != nil {
			return err
		}
		if summary := settingChanges(before, space); summary != "" {
			return writeChange(ctx, qtx, space.ID, authctx.UserID(ctx), spaceChange{Summary: summary})
		}
		return nil
	})
	if err != nil {
		return nil, apierr.NotFoundOr(err, "space")
	}
	a, err := s.actorFor(ctx, space.ID)
	if err != nil {
		return nil, err
	}
	s.bus.Publish(events.SpaceTopic(space.ID), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_SpaceUpdated{
			SpaceUpdated: &realtimev1.SpaceUpdated{Space: toProtoSpace(space, actor{}, authctx.Credential{})},
		},
	}))
	// Turning voice off ends the space's calls.
	if req.Msg.VoiceEnabled != nil && !space.VoiceEnabled {
		s.closeVoiceRooms(ctx, s.voiceChannelIDs(ctx, space.ID)...)
	}
	return connect.NewResponse(&chatv1.UpdateSpaceResponse{Space: toProtoSpace(space, a, callerCredential(ctx))}), nil
}

func (s *Service) TransferOwnership(ctx context.Context, req *connect.Request[chatv1.TransferOwnershipRequest]) (*connect.Response[chatv1.TransferOwnershipResponse], error) {
	if err := s.requirePermission(ctx, req.Msg.SpaceId, authctx.SpaceTransfer); err != nil {
		return nil, err
	}
	userID := authctx.UserID(ctx)
	if req.Msg.UserId == userID {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("you already own this space"))
	}

	// A bot never owns a space.
	if target, err := s.q.GetSpaceMemberRole(ctx, dbgen.GetSpaceMemberRoleParams{
		SpaceID: req.Msg.SpaceId, UserID: req.Msg.UserId,
	}); err == nil && Role(target) == RoleBot {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("a bot can't own a space"))
	} else if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("look up member role: %w", err)
	}

	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		// Demote first: the one-owner index forbids two owners even briefly.
		if _, err := qtx.SetSpaceMemberRole(ctx, dbgen.SetSpaceMemberRoleParams{
			SpaceID: req.Msg.SpaceId, UserID: userID, Role: string(RoleAdmin),
		}); err != nil {
			return fmt.Errorf("demote owner: %w", err)
		}
		promoted, err := qtx.SetSpaceMemberRole(ctx, dbgen.SetSpaceMemberRoleParams{
			SpaceID: req.Msg.SpaceId, UserID: req.Msg.UserId, Role: string(RoleOwner),
		})
		if err != nil {
			return fmt.Errorf("promote new owner: %w", err)
		}
		if promoted == 0 {
			return connect.NewError(connect.CodeNotFound, errors.New("member not found"))
		}
		if err := qtx.UpdateSpaceOwner(ctx, dbgen.UpdateSpaceOwnerParams{ID: req.Msg.SpaceId, OwnerID: req.Msg.UserId}); err != nil {
			return fmt.Errorf("update owner: %w", err)
		}
		return writeChange(ctx, qtx, req.Msg.SpaceId, userID, spaceChange{Summary: "transferred space ownership"})
	})
	if err != nil {
		return nil, err
	}

	s.publishRoleChanged(req.Msg.SpaceId, userID, RoleAdmin)
	s.publishRoleChanged(req.Msg.SpaceId, req.Msg.UserId, RoleOwner)
	space, err := s.q.GetSpace(ctx, req.Msg.SpaceId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "space")
	}
	return connect.NewResponse(&chatv1.TransferOwnershipResponse{Space: toProtoSpace(space, memberActor(RoleAdmin, authctx.IsAdmin(ctx)), callerCredential(ctx))}), nil
}

func (s *Service) DeleteSpace(ctx context.Context, req *connect.Request[chatv1.DeleteSpaceRequest]) (*connect.Response[chatv1.DeleteSpaceResponse], error) {
	if err := s.requirePermission(ctx, req.Msg.SpaceId, authctx.SpaceDelete); err != nil {
		return nil, err
	}
	// Read before the delete cascades the channels away.
	voiceChannels := s.voiceChannelIDs(ctx, req.Msg.SpaceId)
	if err := s.q.DeleteSpace(ctx, req.Msg.SpaceId); err != nil {
		return nil, fmt.Errorf("delete space: %w", err)
	}
	s.closeVoiceRooms(ctx, voiceChannels...)
	// Subscriptions are topic-based, so members still hear this after the
	// rows are gone (and the gateway drops the topic on receipt).
	s.bus.Publish(events.SpaceTopic(req.Msg.SpaceId), events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_SpaceDeleted{
			SpaceDeleted: &realtimev1.SpaceDeleted{SpaceId: req.Msg.SpaceId},
		},
	}))
	return connect.NewResponse(&chatv1.DeleteSpaceResponse{}), nil
}
