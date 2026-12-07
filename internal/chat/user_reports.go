package chat

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
)

// ReportUser files a report of a person with the server's admins.
func (s *Service) ReportUser(ctx context.Context, req *connect.Request[chatv1.ReportUserRequest]) (*connect.Response[chatv1.ReportUserResponse], error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errors.New("not implemented yet"))
}

// ListUserReports lists the server's cases about people for an admin.
func (s *Service) ListUserReports(ctx context.Context, req *connect.Request[chatv1.ListUserReportsRequest]) (*connect.Response[chatv1.ListUserReportsResponse], error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errors.New("not implemented yet"))
}

// ResolveUserReport closes a case about a person.
func (s *Service) ResolveUserReport(ctx context.Context, req *connect.Request[chatv1.ResolveUserReportRequest]) (*connect.Response[chatv1.ResolveUserReportResponse], error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errors.New("not implemented yet"))
}
