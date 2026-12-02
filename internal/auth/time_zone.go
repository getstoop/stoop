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
	"github.com/getstoop/stoop/internal/zone"
)

// Local time: a device reports the zone it is in, and a person's profile
// says what time it is there while their show_local_time switch is on.

func (s *Service) ReportTimeZone(ctx context.Context, req *connect.Request[authv1.ReportTimeZoneRequest]) (*connect.Response[authv1.ReportTimeZoneResponse], error) {
	if err := refuseBotCaller(ctx, "a bot has no local time"); err != nil {
		return nil, err
	}
	if _, ok := zone.Load(req.Msg.TimeZone); !ok {
		return nil, apierr.Field(connect.CodeInvalidArgument, "time_zone",
			errors.New("that time zone is not one the server knows"))
	}
	// The same zone again matches no row and writes nothing.
	if _, err := s.q.SetTimeZone(ctx, dbgen.SetTimeZoneParams{
		ID: authctx.UserID(ctx), TimeZone: req.Msg.TimeZone,
	}); err != nil {
		return nil, fmt.Errorf("set time zone: %w", err)
	}
	return connect.NewResponse(&authv1.ReportTimeZoneResponse{}), nil
}

// shownTimeZone is the zone a profile carries: none unless the person
// lets it show, and never for a bot or a deleted account.
func shownTimeZone(row dbgen.GetUserProfileRow) string {
	if !row.ShowLocalTime || row.DeletedAt != nil || row.Kind != string(authctx.KindPerson) {
		return ""
	}
	return row.TimeZone
}
