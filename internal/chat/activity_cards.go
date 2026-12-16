package chat

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

// ListActivityCards is not built yet: the proto lands first so the web
// can be written against it.
func (s *Service) ListActivityCards(context.Context, *connect.Request[chatv1.ListActivityCardsRequest]) (*connect.Response[chatv1.ListActivityCardsResponse], error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errors.New("not built yet"))
}
