package files

import (
	"context"
	"fmt"
	"time"
)

// The reap_uploads job. See docs/architecture/files.md → Chunked uploads.

const (
	// ReapUploadsKind is the job kind internal/app registers for
	// ReapUploads, every ReapUploadsInterval.
	ReapUploadsKind     = "reap_uploads"
	ReapUploadsInterval = 15 * time.Minute
	// reapUploadsIdle is how long an unfinished upload may receive
	// nothing before it is removed.
	reapUploadsIdle = time.Hour
)

// ReapReport is what one pass removed.
type ReapReport struct {
	Uploads int
	// Bytes is what had arrived of them, which is what the disk got back.
	Bytes int64
}

// ReapUploads removes the chunked uploads that have received nothing for
// an hour: row and blob, under the upload's lock. One a request holds is
// left for the next pass. Pending avatars and icons are not its
// business.
func (s *Service) ReapUploads(ctx context.Context, now time.Time) (ReapReport, error) {
	var report ReapReport
	// With the dispatcher in its own process nothing else prunes the
	// entries this pass makes for the uploads it leaves alone.
	s.uploads.prune(now.Add(-reapUploadsIdle))
	rows, err := s.q.ListPendingUploads(ctx)
	if err != nil {
		return report, fmt.Errorf("list unfinished uploads: %w", err)
	}
	for _, file := range rows {
		// The blob can only be younger than its row.
		if now.Sub(file.CreatedAt) <= reapUploadsIdle {
			continue
		}
		state, ok := s.uploads.tryAcquire(file.ID)
		if !ok {
			continue
		}
		received, active, err := s.uploadReceived(ctx, file)
		if err != nil || now.Sub(active) <= reapUploadsIdle {
			s.uploads.release(state)
			if err != nil {
				s.log.Warn("reap uploads: could not read progress", "file_id", file.ID, "err", err)
			}
			continue
		}
		removed, err := s.removeUpload(ctx, file, state)
		if err != nil {
			s.log.Warn("reap uploads: could not remove", "file_id", file.ID, "err", err)
			continue
		}
		if !removed {
			continue
		}
		report.Uploads++
		report.Bytes += received
		s.log.Info("stalled upload removed", "file_id", file.ID, "owner_id", file.OwnerID,
			"received", received, "size", file.Size,
			"age", now.Sub(file.CreatedAt).Round(time.Second), "idle", now.Sub(active).Round(time.Second))
	}
	return report, nil
}
