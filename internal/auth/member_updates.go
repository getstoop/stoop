package auth

import "context"

// MemberAnnouncer is auth's port onto chat for a change other people
// must see at once: a rename (the messages that mention the person read
// back with the new handle) and a deactivation or reactivation (the
// person leaves other people's lists of people, or comes back). Chat
// publishes member_updated wherever the person is shown.
type MemberAnnouncer interface {
	AnnounceMemberUpdated(ctx context.Context, userID string)
}

// UseMemberAnnouncer wires the port. Set once at startup; without it the
// change shows on the next load.
func (s *Service) UseMemberAnnouncer(announcer MemberAnnouncer) {
	s.memberUpdates = announcer
}

// announceMember tells everyone who shows the person, once the write
// has committed.
func (s *Service) announceMember(ctx context.Context, userID string) {
	if s.memberUpdates != nil {
		s.memberUpdates.AnnounceMemberUpdated(ctx, userID)
	}
}
