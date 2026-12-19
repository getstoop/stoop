package chat

import (
	"context"
	"fmt"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/dbgen"
)

// resolvedRecipients keeps deactivated accounts, deleted ones included,
// out of what a new message writes per person: its mention rows and its
// Activity items. Nobody reads those while the account is off, so they
// would only pile up; nothing is written for the time away, and a
// reactivated account hears of new messages again.
//
// It is resolved before the write's transaction opens and holds nothing
// but the answer, so nothing under the channel row can reach the
// directory, whose read takes a second pool connection (messaging.md →
// Activity). An id the write meets that was not resolved beforehand, or
// that the directory does not know, is kept: at worst someone
// deactivated in that instant gets one item.
type resolvedRecipients struct {
	deactivated map[string]bool
}

// recipientsFrom is the answer for records already in hand.
func recipientsFrom(users map[string]UserRecord) resolvedRecipients {
	deactivated := make(map[string]bool, len(users))
	for id, user := range users {
		if user.Deactivated {
			deactivated[id] = true
		}
	}
	return resolvedRecipients{deactivated: deactivated}
}

// resolveRecipients looks the people a write may tell up in one
// directory call. Call it before the transaction.
func (s *Service) resolveRecipients(ctx context.Context, ids []string) (resolvedRecipients, error) {
	users, err := s.usersByID(ctx, ids)
	if err != nil {
		return resolvedRecipients{}, fmt.Errorf("look up recipients: %w", err)
	}
	return recipientsFrom(users), nil
}

// active is ids less the deactivated accounts among them.
func (r resolvedRecipients) active(ids []string) []string {
	kept := make([]string, 0, len(ids))
	for _, id := range ids {
		if !r.deactivated[id] {
			kept = append(kept, id)
		}
	}
	return kept
}

// authorAndRecipients resolves, in one directory call before the
// transaction, the author of a row that only a conversation hears of (a
// poll, its closing row) and, in a conversation, the people in it.
func (s *Service) authorAndRecipients(ctx context.Context, authorID string, channel dbgen.Channel, participants []string) (map[string]*chatv1.MessageAuthor, resolvedRecipients, error) {
	lookup := []string{authorID}
	if isDM(channel) {
		lookup = append(lookup, participants...)
	}
	users, err := s.usersByID(ctx, lookup)
	if err != nil {
		return nil, resolvedRecipients{}, fmt.Errorf("resolve authors: %w", err)
	}
	authors := map[string]*chatv1.MessageAuthor{}
	if user, ok := users[authorID]; ok {
		authors[authorID] = authorOf(user)
	}
	return authors, recipientsFrom(users), nil
}

// eventRecipients resolves, before the transaction, the people going to
// an event, less except: who its start and change lines tell.
func (s *Service) eventRecipients(ctx context.Context, eventID string, except *string) (resolvedRecipients, error) {
	goers, err := s.q.ListEventGoers(ctx, dbgen.ListEventGoersParams{MessageID: eventID, ExceptUserID: except})
	if err != nil {
		return resolvedRecipients{}, fmt.Errorf("list who is going: %w", err)
	}
	return s.resolveRecipients(ctx, goers)
}
