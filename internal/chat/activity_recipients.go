package chat

import (
	"context"
	"fmt"
)

// recipientCheck keeps deactivated accounts, deleted ones included, out
// of what a new message writes per person: its mention rows and its
// Activity items. Nobody reads those while the account is off, so they
// would only pile up; nothing is written for the time away, and a
// reactivated account hears of new messages again. It remembers whom it
// has looked up, so a send that seeds it with the people it resolved
// anyway asks the directory again only for someone it meets later.
type recipientCheck struct {
	users    UserDirectory
	inactive map[string]bool
	seen     map[string]bool
}

// newRecipientCheck starts a check with the records already in hand.
func (s *Service) newRecipientCheck(known map[string]UserRecord) *recipientCheck {
	check := &recipientCheck{users: s.users, inactive: map[string]bool{}, seen: map[string]bool{}}
	for id, user := range known {
		check.seen[id] = true
		check.inactive[id] = user.Deactivated
	}
	return check
}

// active is ids less the deactivated accounts, in one directory call for
// whichever of them it has not seen. An id the directory does not know
// is kept.
func (c *recipientCheck) active(ctx context.Context, ids []string) ([]string, error) {
	var unseen []string
	for _, id := range ids {
		if !c.seen[id] {
			c.seen[id] = true
			unseen = append(unseen, id)
		}
	}
	if len(unseen) > 0 {
		records, err := c.users.GetUsers(ctx, unseen)
		if err != nil {
			return nil, fmt.Errorf("look up recipients: %w", err)
		}
		for _, record := range records {
			c.inactive[record.ID] = record.Deactivated
		}
	}
	kept := make([]string, 0, len(ids))
	for _, id := range ids {
		if !c.inactive[id] {
			kept = append(kept, id)
		}
	}
	return kept, nil
}
