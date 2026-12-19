package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

func isDM(c dbgen.Channel) bool { return c.SpaceID == nil }

// spaceOf is the channel's space id, "" for a direct message. Events and
// protos carry that "" so clients can tell the two apart.
func spaceOf(c dbgen.Channel) string {
	if c.SpaceID == nil {
		return ""
	}
	return *c.SpaceID
}

// accessChannel loads a channel the caller may read: a member of its
// space, or a participant in the direct message. Membership is checked
// before the row is read so an outsider learns nothing from the error.
// A hidden voice channel is not found.
func (s *Service) accessChannel(ctx context.Context, channelID string) (dbgen.Channel, error) {
	if err := s.requireChannelMember(ctx, channelID); err != nil {
		return dbgen.Channel{}, err
	}
	return s.memberChannel(ctx, channelID)
}

// people is who a channel's events go to by name: a direct message's
// participants or a private channel's people. nil for a public channel,
// whose events go to its space with no lookup.
func (s *Service) people(ctx context.Context, channel dbgen.Channel) ([]string, error) {
	return peopleWith(ctx, s.q, channel)
}

// peopleWith is people read through the given queries, for a caller
// inside a transaction.
func peopleWith(ctx context.Context, queries *dbgen.Queries, channel dbgen.Channel) ([]string, error) {
	switch {
	case isDM(channel):
		return queries.ListDMMembers(ctx, channel.ID)
	case channel.Private:
		return queries.ListPrivateChannelMemberIDs(ctx, channel.ID)
	default:
		return nil, nil
	}
}

// writableChannel loads a channel the caller may write in: accessChannel,
// plus, in a direct message, the block rule and the rule that a
// one-to-one conversation with a deleted or deactivated account is
// read-only. Every RPC that adds to or changes what the other side sees
// — send, edit, react — goes through this one, so a kick, a ban, a block
// or the other person's deletion or deactivation stops all three
// together. The
// channel's people come back with it (see people), for the rest of the
// request to use.
func (s *Service) writableChannel(ctx context.Context, channelID string) (dbgen.Channel, []string, error) {
	channel, err := s.accessChannel(ctx, channelID)
	if err != nil {
		return dbgen.Channel{}, nil, err
	}
	if err := requireChannelAction(ctx, channel, authctx.MessagesPost, authctx.DMsPost); err != nil {
		return dbgen.Channel{}, nil, err
	}
	participants, err := s.people(ctx, channel)
	if err != nil {
		return dbgen.Channel{}, nil, fmt.Errorf("list participants: %w", err)
	}
	if !isDM(channel) {
		return channel, participants, nil
	}
	blocked, err := s.dmBlocked(ctx, participants, authctx.UserID(ctx))
	if err != nil {
		return dbgen.Channel{}, nil, err
	}
	if blocked {
		return dbgen.Channel{}, nil, blockRefusal(len(participants), errBlockedGroupSend)
	}
	if err := s.refuseInactivePair(ctx, participants, authctx.UserID(ctx)); err != nil {
		return dbgen.Channel{}, nil, err
	}
	return channel, participants, nil
}

// errDeletedPair and errDeactivatedPair are the refusals for writing in a
// one-to-one conversation whose other person deleted their account, or
// had it deactivated by an admin.
var (
	errDeletedPair = connect.NewError(connect.CodeFailedPrecondition,
		errors.New("this account was deleted, so the conversation is read-only"))
	errDeactivatedPair = connect.NewError(connect.CodeFailedPrecondition,
		errors.New("this account is deactivated, so the conversation is read-only"))
)

// refuseInactivePair makes a one-to-one conversation read-only while the
// other person's account is deleted or deactivated: nobody is there to
// read what is written. Reactivating the account makes it writable
// again. A group is left as it is, since the others still read it, and
// so are a person's own notes.
func (s *Service) refuseInactivePair(ctx context.Context, participants []string, userID string) error {
	if len(participants) != 2 {
		return nil
	}
	other := participants[0]
	if other == userID {
		other = participants[1]
	}
	user, found, err := s.lookupUser(ctx, other)
	if err != nil {
		return fmt.Errorf("look up participant: %w", err)
	}
	switch {
	case !found:
		return nil
	case user.Deleted:
		return errDeletedPair
	case user.Deactivated:
		return errDeactivatedPair
	}
	return nil
}

// publishChannel delivers an event to everyone who can see the channel:
// the space's topic for a public channel, or the personal topic of each
// person in a direct message or a private channel (which every
// connection already subscribes to, so the gateway keeps no per-channel
// bookkeeping).
func (s *Service) publishChannel(ctx context.Context, channel dbgen.Channel, ev *realtimev1.ServerEvent) {
	participants, err := s.people(ctx, channel)
	if err != nil {
		slog.Default().Warn("could not list a channel's people for an event", "channel_id", channel.ID, "err", err)
		return
	}
	s.publishTo(channel, participants, ev)
}

// publishTo is publishChannel with the channel's people already in hand,
// as writableChannel returns them.
func (s *Service) publishTo(channel dbgen.Channel, participants []string, ev *realtimev1.ServerEvent) {
	if !isDM(channel) && !channel.Private {
		s.bus.Publish(events.SpaceTopic(*channel.SpaceID), ev)
		return
	}
	for _, id := range participants {
		s.bus.Publish(events.UserTopic(id), ev)
	}
}

// notInChannel is the refusal for someone who may not read a channel. A
// private channel is not found, and so is an id that names no channel:
// the two must read the same, or the answer would confirm that a private
// channel exists.
func (s *Service) notInChannel(ctx context.Context, channelID string) error {
	channel, err := s.q.GetChannel(ctx, channelID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && channel.Private) {
		return errChannelNotFound()
	}
	if err != nil {
		return fmt.Errorf("look up channel: %w", err)
	}
	return connect.NewError(connect.CodePermissionDenied,
		errors.New("not a member of this channel's space"))
}

func errChannelNotFound() error {
	return connect.NewError(connect.CodeNotFound, errors.New("channel not found"))
}

func errMessageNotFound() error {
	return connect.NewError(connect.CodeNotFound, errors.New("message not found"))
}

// requireInPrivate refuses a caller who is not in a private channel. A
// space permission reaches a public channel on its own; a private one
// also needs the caller in it.
func (s *Service) requireInPrivate(ctx context.Context, channel dbgen.Channel) error {
	if !channel.Private {
		return nil
	}
	ok, err := s.q.IsPrivateChannelMember(ctx, dbgen.IsPrivateChannelMemberParams{
		ChannelID: channel.ID, UserID: authctx.UserID(ctx),
	})
	if err != nil {
		return fmt.Errorf("check channel membership: %w", err)
	}
	if !ok {
		return errChannelNotFound()
	}
	return nil
}

// requireManageChannel is the channels.manage gate for a channel's own
// settings and people. An admin passes without being in a private
// channel. Anyone else outside one is told it is not found, so the
// refusal does not confirm it exists.
func (s *Service) requireManageChannel(ctx context.Context, channel dbgen.Channel) error {
	err := s.requirePermission(ctx, *channel.SpaceID, authctx.ChannelsManage)
	if err != nil && s.requireInPrivate(ctx, channel) != nil {
		return errChannelNotFound()
	}
	return err
}

// requireOnMessageIn is the gate for acting on someone else's message:
// the space permission, and in a private channel being in it. Outside
// it, the message is not found whatever the caller may do in the space.
func (s *Service) requireOnMessageIn(ctx context.Context, channel dbgen.Channel, action authctx.Action) error {
	if s.requireInPrivate(ctx, channel) != nil {
		return errMessageNotFound()
	}
	return s.requirePermission(ctx, *channel.SpaceID, action)
}

// memberChannel loads a channel for someone already known to be in it. A
// hidden voice channel is not found.
func (s *Service) memberChannel(ctx context.Context, channelID string) (dbgen.Channel, error) {
	channel, err := s.q.GetChannel(ctx, channelID)
	if err != nil {
		return dbgen.Channel{}, apierr.NotFoundOr(err, "channel")
	}
	hidden, err := s.hiddenChannel(ctx, channel)
	if err != nil {
		return dbgen.Channel{}, err
	}
	if hidden {
		return dbgen.Channel{}, errChannelNotFound()
	}
	return channel, nil
}

// listChannels is a space's channels as its members see them.
func (s *Service) listChannels(ctx context.Context, spaceID, userID string) ([]dbgen.ListChannelsBySpaceRow, error) {
	rows, err := s.q.ListChannelsBySpace(ctx, dbgen.ListChannelsBySpaceParams{
		SpaceID: spaceID, UserID: userID,
	})
	if err != nil {
		return nil, fmt.Errorf("list channels: %w", err)
	}
	on, err := s.voiceOn(ctx, spaceID)
	if err != nil || on {
		return rows, err
	}
	shown := rows[:0]
	for _, row := range rows {
		if !isVoice(row.Channel) {
			shown = append(shown, row)
		}
	}
	return shown, nil
}
