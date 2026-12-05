package chat

import (
	"context"
	"fmt"
	"log/slog"
	"time"
)

// Report retention: a closed case is deleted 90 days after it closed,
// with its filings. An open case is never swept. See
// docs/architecture/messaging.md → Reports → Retention.

// reportRetention is how long a closed case is kept. Fixed.
const reportRetention = 90 * 24 * time.Hour

// SweepReports deletes the cases closed more than reportRetention before
// now and reports how many went.
func (s *Service) SweepReports(ctx context.Context, now time.Time) (int64, error) {
	cutoff := now.Add(-reportRetention)
	removed, err := s.q.DeleteClosedMessageReportsBefore(ctx, &cutoff)
	if err != nil {
		return 0, fmt.Errorf("delete closed reports: %w", err)
	}
	if removed > 0 {
		slog.Default().Info("closed reports past retention deleted", "removed", removed)
	}
	return removed, nil
}

// SweepReportsKind is the job kind internal/app registers for SweepReports.
const SweepReportsKind = "sweep_reports"
