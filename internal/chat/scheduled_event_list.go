package chat

import (
	"context"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// Listing a space's events (docs/architecture/messaging.md → Events).

// maxListedEvents is how many events ListEvents returns.
const maxListedEvents = 100

// ListEvents returns the cards of a space's events that are upcoming or
// happening now and not cancelled, in the channels the caller can read,
// earliest start first. Any member of the space may ask.
func (s *Service) ListEvents(ctx context.Context, req *connect.Request[chatv1.ListEventsRequest]) (*connect.Response[chatv1.ListEventsResponse], error) {
	spaceID := req.Msg.GetSpaceId()
	if spaceID == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("space_id is required"))
	}
	if err := s.requireSpaceMember(ctx, spaceID); err != nil {
		return nil, err
	}
	rows, err := s.q.ListUpcomingEvents(ctx, dbgen.ListUpcomingEventsParams{
		SpaceID: spaceID, UserID: authctx.UserID(ctx), Now: time.Now(), Lim: maxListedEvents,
	})
	if err != nil {
		return nil, fmt.Errorf("list upcoming events: %w", err)
	}
	messages, err := s.hydrateMessages(ctx, spaceID, rows)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.ListEventsResponse{Messages: messages}), nil
}
