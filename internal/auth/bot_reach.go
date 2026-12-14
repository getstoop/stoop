package auth

import (
	"context"
	"slices"

	"github.com/getstoop/stoop/internal/authctx"
)

// SpaceMembership is auth's port onto chat for what a bot may see of
// other accounts: its own, and the members of the spaces its credential
// is bound to. Nothing else on the server.
type SpaceMembership interface {
	IsSpaceMember(ctx context.Context, userID, spaceID string) (bool, error)
}

// UseSpaceMembership wires the port. Set once at startup; without it a
// bot sees no other account.
func (s *Service) UseSpaceMembership(members SpaceMembership) { s.members = members }

// botMaySee reports whether the caller may see the account: always for a
// person, and for a bot only itself or a member of a space its
// credential is bound to and the bot is still in. The bot's own
// membership is asked here too, as every space handler asks it, rather
// than trusting the bound alone.
func (s *Service) botMaySee(ctx context.Context, userID string) (bool, error) {
	id, _ := authctx.From(ctx)
	if id.Kind != authctx.KindBot || id.UserID == userID {
		return true, nil
	}
	if s.members == nil || !id.Credential.Bounded {
		return false, nil
	}
	for _, spaceID := range slices.Compact(slices.Clone(id.Credential.Spaces)) {
		in, err := s.members.IsSpaceMember(ctx, id.UserID, spaceID)
		if err != nil {
			return false, err
		}
		if !in {
			continue
		}
		member, err := s.members.IsSpaceMember(ctx, userID, spaceID)
		if err != nil || member {
			return member, err
		}
	}
	return false, nil
}
