package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"github.com/jackc/pgx/v5"

	"github.com/getstoop/stoop/internal/dbgen"
)

// RemovePerson is auth's port for an account being deleted. Every space
// they own goes to its longest-serving admin (never a bot, whose role is
// not admin), or to fallbackOwnerID
// (the longest-serving instance admin) when it has none; then they leave
// every space, and the spaces left are returned for AnnounceDeparture.
// Conversations are left as they are: a deleted person's messages stay,
// and so does the other side's view of them. The reports they filed are
// deleted; the cases stay (reports.go). The cases about them, as a
// person reported to the server's admins, are deleted (user_reports.go).
func (s *Service) RemovePerson(ctx context.Context, userID, fallbackOwnerID string) ([]string, error) {
	owned, err := s.q.ListOwnedSpaceIDs(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list owned spaces: %w", err)
	}
	for _, spaceID := range owned {
		heir, err := s.q.LongestServingAdmin(ctx, spaceID)
		if errors.Is(err, pgx.ErrNoRows) {
			heir = fallbackOwnerID
		} else if err != nil {
			return nil, fmt.Errorf("find an heir: %w", err)
		}
		if heir == "" {
			return nil, errors.New("no admin to take over a space you own")
		}
		if err := s.handOver(ctx, spaceID, userID, heir); err != nil {
			return nil, err
		}
	}
	spaces, err := s.q.ListSpaceIDsByUser(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list spaces: %w", err)
	}
	for index, spaceID := range spaces {
		left, err := s.removeMember(ctx, spaceID, userID)
		if err != nil {
			// The spaces already left stay left, and the account stays
			// live: those spaces hear that the person has gone, as they
			// would from a leave, rather than wait on a deletion that
			// may not come.
			s.AnnounceDeparture(ctx, userID, spaces[:index])
			return nil, fmt.Errorf("leave space: %w", err)
		}
		// Now, while the account still reads as itself: each private
		// channel's "left" row goes out with the person's old name, and
		// clients correct it through the profile once AnnounceDeparture
		// has them refetch it.
		s.announceLeftChannels(ctx, userID, left)
	}
	// Once they are out of every space and can file no more. On a
	// failure the spaces hear of the leave, as above.
	if err := s.q.DeleteMessageReportFilingsBy(ctx, userID); err != nil {
		s.AnnounceDeparture(ctx, userID, spaces)
		return nil, fmt.Errorf("delete report filings: %w", err)
	}
	// The same for reports of people, and the cases about them go too: a
	// deleted account is beyond an admin's review (user_reports.go).
	subjects, err := s.q.DeleteUserReportFilingsBy(ctx, userID)
	if err != nil {
		s.AnnounceDeparture(ctx, userID, spaces)
		return nil, fmt.Errorf("delete person report filings: %w", err)
	}
	removed, err := s.q.DeleteUserReportsAbout(ctx, userID)
	if err != nil {
		s.AnnounceDeparture(ctx, userID, spaces)
		return nil, fmt.Errorf("delete reports about them: %w", err)
	}
	// The admins' queue changed, less for the people those cases are
	// about and for the person going.
	if removed > 0 || len(subjects) > 0 {
		s.publishUserReportsChanged(ctx, append(subjects, userID)...)
	}
	return spaces, nil
}

// AnnounceDeparture tells each space the person has gone and drops them
// from its voice. Normally it runs once the account reads as deleted:
// clients refetch their messages on the event, and what they fetch then
// carries the deleted author. When the deletion fails after the spaces
// were left (here in RemovePerson, or in auth after it), it runs anyway
// for an account still live, as a leave would.
func (s *Service) AnnounceDeparture(ctx context.Context, userID string, spaceIDs []string) {
	for _, spaceID := range spaceIDs {
		s.publishMemberRemoved(spaceID, userID, false)
		s.evictFromSpaceVoice(ctx, spaceID, userID)
	}
}

// handOver makes heir the owner of a space, joining them to it first when
// they are not a member. The outgoing owner is demoted in the same
// transaction: the one-owner index forbids two, even briefly.
func (s *Service) handOver(ctx context.Context, spaceID, from, to string) error {
	var joined bool
	err := s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if _, err := qtx.SetSpaceMemberRole(ctx, dbgen.SetSpaceMemberRoleParams{SpaceID: spaceID, UserID: from, Role: string(RoleAdmin)}); err != nil {
			return fmt.Errorf("demote owner: %w", err)
		}
		promoted, err := qtx.SetSpaceMemberRole(ctx, dbgen.SetSpaceMemberRoleParams{SpaceID: spaceID, UserID: to, Role: string(RoleOwner)})
		if err != nil {
			return fmt.Errorf("promote heir: %w", err)
		}
		joined = promoted == 0
		if joined {
			if err := qtx.CreateSpaceMember(ctx, dbgen.CreateSpaceMemberParams{SpaceID: spaceID, UserID: to, Role: string(RoleOwner)}); err != nil {
				return fmt.Errorf("add heir: %w", err)
			}
		}
		if err := qtx.UpdateSpaceOwner(ctx, dbgen.UpdateSpaceOwnerParams{ID: spaceID, OwnerID: to}); err != nil {
			return fmt.Errorf("update owner: %w", err)
		}
		return nil
	})
	if err != nil {
		return err
	}
	if joined {
		if space, err := s.q.GetSpace(ctx, spaceID); err == nil {
			s.publishSpaceJoined(to, space, memberActor(RoleOwner, false))
		}
	}
	s.publishRoleChanged(spaceID, to, RoleOwner)
	return nil
}

// EvictFromVoice is auth's port for a deactivated account: it takes the
// person out of the voice rooms of every space they are in. Best-effort,
// as every voice eviction is; the deactivation has already committed.
func (s *Service) EvictFromVoice(ctx context.Context, userID string) {
	if s.rooms == nil {
		return
	}
	// One detached deadline over the lookup and every room, so a dead
	// sidecar costs one timeout however many spaces the person is in, and
	// a caller that hung up after the commit does not cancel the eviction.
	ctx, cancel := cleanupCtx(ctx)
	defer cancel()
	spaces, err := s.q.ListSpaceIDsByUser(ctx, userID)
	if err != nil {
		slog.Default().Warn("could not list a deactivated account's spaces to leave their voice rooms",
			"user_id", userID, "err", err)
		return
	}
	for _, spaceID := range spaces {
		s.removeFromSpaceRooms(ctx, spaceID, userID)
	}
}

// EvictFromSpaceVoice takes a user out of one space's voice rooms: auth's
// answer to revoking a bot's token for that space. Best-effort.
func (s *Service) EvictFromSpaceVoice(ctx context.Context, spaceID, userID string) {
	s.evictFromSpaceVoice(ctx, spaceID, userID)
}
