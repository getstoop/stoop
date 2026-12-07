package chat

import (
	"context"
	"fmt"
	"log/slog"
	"time"
)

// Report retention: a closed case, of a message or of a person, is
// deleted 90 days after it closed, with its filings. An open case is never swept. See
// docs/architecture/messaging.md → Reports → Retention.

// reportRetention is how long a closed case is kept. Fixed.
const reportRetention = 90 * 24 * time.Hour

// SweptReports is what one SweepReports run deleted: closed cases about
// messages and closed cases about people.
type SweptReports struct {
	MessageReports int64
	UserReports    int64
}

// SweepReports deletes the cases, of messages and of people, closed more
// than reportRetention before now and reports how many went.
func (s *Service) SweepReports(ctx context.Context, now time.Time) (SweptReports, error) {
	cutoff := now.Add(-reportRetention)
	var swept SweptReports
	var err error
	if swept.MessageReports, err = s.q.DeleteClosedMessageReportsBefore(ctx, &cutoff); err != nil {
		return swept, fmt.Errorf("delete closed reports: %w", err)
	}
	if swept.UserReports, err = s.q.DeleteClosedUserReportsBefore(ctx, &cutoff); err != nil {
		return swept, fmt.Errorf("delete closed person reports: %w", err)
	}
	if swept.MessageReports > 0 || swept.UserReports > 0 {
		slog.Default().Info("closed reports past retention deleted",
			"removed", swept.MessageReports, "person_reports_removed", swept.UserReports)
	}
	return swept, nil
}

// SweepReportsKind is the job kind internal/app registers for SweepReports.
const SweepReportsKind = "sweep_reports"
