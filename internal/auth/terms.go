package auth

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// Terms of use: the server records the highest version a person accepted.
// The clients gate on it; the server refuses nothing on account of terms.

func (s *Service) AcceptTerms(ctx context.Context, req *connect.Request[authv1.AcceptTermsRequest]) (*connect.Response[authv1.AcceptTermsResponse], error) {
	if err := refuseBotCaller(ctx, "a bot does not accept terms"); err != nil {
		return nil, err
	}
	if req.Msg.Version <= 0 {
		return nil, apierr.Field(connect.CodeInvalidArgument, "version",
			errors.New("the terms version must be 1 or more"))
	}
	accepted, err := s.q.AcceptTerms(ctx, dbgen.AcceptTermsParams{
		ID: authctx.UserID(ctx), AcceptedTermsVersion: req.Msg.Version,
	})
	if err != nil {
		return nil, fmt.Errorf("accept terms: %w", err)
	}
	return connect.NewResponse(&authv1.AcceptTermsResponse{AcceptedTermsVersion: accepted}), nil
}
