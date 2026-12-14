package chat

import (
	"context"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// What the integrations module asks chat for, through its SpaceAccess
// port. Configuring integrations is instance.integrations.manage, checked
// there; nothing here consults a space permission.

// mayNotifyEntireChannel is the @channel gate: the credential covers it in
// this channel and the author's role holds it.
func (s *Service) mayNotifyEntireChannel(ctx context.Context, channel dbgen.Channel) bool {
	if !authctx.CoversChannel(ctx, authctx.MessagesNotifyEntireChannel, spaceOf(channel), channel.ID) {
		return false
	}
	a, err := s.actorFor(ctx, *channel.SpaceID)
	if err != nil || (!a.member && !a.instanceAdmin) {
		return false
	}
	return allowed(a, authctx.MessagesNotifyEntireChannel, false)
}

// ChannelSpace returns a space channel's space id.
func (s *Service) ChannelSpace(ctx context.Context, channelID string) (string, error) {
	channel, err := s.q.GetChannel(ctx, channelID)
	if err != nil || isDM(channel) {
		return "", connect.NewError(connect.CodeNotFound, errors.New("channel not found"))
	}
	return *channel.SpaceID, nil
}

func (s *Service) SpaceName(ctx context.Context, spaceID string) (string, error) {
	space, err := s.q.GetSpace(ctx, spaceID)
	if err != nil {
		return "", apierr.NotFoundOr(err, "space")
	}
	return space.Name, nil
}

// AddBotMember puts a bot into a space with the Bot role, the only role
// a bot holds; already in is fine. A ban holds for a bot as for anyone.
func (s *Service) AddBotMember(ctx context.Context, spaceID, userID string) error {
	space, err := s.q.GetSpace(ctx, spaceID)
	if err != nil {
		return apierr.NotFoundOr(err, "space")
	}
	isMember, err := s.q.IsSpaceMember(ctx, dbgen.IsSpaceMemberParams{SpaceID: spaceID, UserID: userID})
	if err != nil {
		return fmt.Errorf("check membership: %w", err)
	}
	if isMember {
		return nil
	}
	if err := s.refuseIfBanned(ctx, spaceID, userID); err != nil {
		return err
	}
	if err := s.q.CreateSpaceMember(ctx, dbgen.CreateSpaceMemberParams{
		SpaceID: spaceID, UserID: userID, Role: string(RoleBot),
	}); err != nil {
		return fmt.Errorf("add member: %w", err)
	}
	s.publishSpaceJoined(userID, space, memberActor(RoleBot, false))
	return nil
}

// RemoveBotMember takes a bot out of a space the way a kick does: the
// row and its mute go, each private channel it was in records that it
// left, the space hears it, and voice drops it.
func (s *Service) RemoveBotMember(ctx context.Context, spaceID, userID string) error {
	role, err := s.q.GetSpaceMemberRole(ctx, dbgen.GetSpaceMemberRoleParams{SpaceID: spaceID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return connect.NewError(connect.CodeNotFound, errors.New("the bot is not a member of that space"))
	}
	if err != nil {
		return fmt.Errorf("look up member role: %w", err)
	}
	// A bot never owns a space, so nothing but the Bot role is expected.
	if Role(role) != RoleBot {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("that member is not a bot"))
	}
	if err := s.removeFromSpace(ctx, spaceID, userID, true); err != nil {
		return fmt.Errorf("remove member: %w", err)
	}
	return nil
}

// MemberSince is when the user joined the space, and false when they are
// not a member: the membership a bot token is minted under.
func (s *Service) MemberSince(ctx context.Context, userID, spaceID string) (time.Time, bool, error) {
	row, err := s.q.GetSpaceMember(ctx, dbgen.GetSpaceMemberParams{SpaceID: spaceID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, false, nil
	}
	if err != nil {
		return time.Time{}, false, fmt.Errorf("look up member: %w", err)
	}
	return row.JoinedAt, true, nil
}

// HeldSpaceActions is every space action the caller's identity holds in
// a space, whatever its credential carries: the cap on what it may give a
// bot's token there. None outside a space it is not in.
func (s *Service) HeldSpaceActions(ctx context.Context, spaceID string) ([]authctx.Action, error) {
	space, err := s.q.GetSpace(ctx, spaceID)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "space")
	}
	caller, err := s.actorFor(ctx, spaceID)
	if err != nil {
		return nil, err
	}
	return spacePermissions(caller, space, authctx.Credential{}), nil
}

// Member is one space member as the roster renders it.
func (s *Service) Member(ctx context.Context, spaceID, userID string) (*chatv1.Member, error) {
	row, err := s.q.GetSpaceMember(ctx, dbgen.GetSpaceMemberParams{SpaceID: spaceID, UserID: userID})
	if err != nil {
		return nil, apierr.NotFoundOr(err, "member")
	}
	members, err := s.toProtoMembers(ctx, []dbgen.SpaceMember{row})
	if err != nil {
		return nil, err
	}
	return members[0], nil
}
