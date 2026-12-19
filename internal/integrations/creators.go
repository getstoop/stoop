package integrations

import (
	"context"
	"fmt"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/accesswire"
)

// Creators: who made a bot, a token or a webhook, as the API returns
// them. The ids are stored; auth supplies the names through the port.

// creators is the people behind the given ids, by id.
type creators map[string]Person

// creatorsOf looks up every id given; empty ids are skipped.
func (s *Service) creatorsOf(ctx context.Context, ids ...string) (creators, error) {
	var wanted []string
	seen := map[string]bool{}
	for _, id := range ids {
		if id != "" && !seen[id] {
			seen[id] = true
			wanted = append(wanted, id)
		}
	}
	if len(wanted) == 0 {
		return creators{}, nil
	}
	people, err := s.bots.People(ctx, wanted)
	if err != nil {
		return nil, fmt.Errorf("look up creators: %w", err)
	}
	return people, nil
}

// proto is the person reference for id, or nil when there is none.
func (c creators) proto(id string) *chatv1.MessageAuthor {
	person, ok := c[id]
	if !ok {
		return nil
	}
	return &chatv1.MessageAuthor{
		Id: person.ID, Username: person.Username, DisplayName: person.DisplayName, AvatarFileId: person.AvatarFileID,
		Kind: accesswire.KindToProto(person.Kind), Deleted: person.Deleted, Deactivated: person.Deactivated,
	}
}

// botCreatorIDs is the creators of the bots and of the credentials.
func botCreatorIDs(bots []Bot, creds []Credential) []string {
	ids := make([]string, 0, len(bots)+len(creds))
	for _, bot := range bots {
		ids = append(ids, bot.CreatedBy)
	}
	for _, cred := range creds {
		ids = append(ids, cred.CreatedBy)
	}
	return ids
}
