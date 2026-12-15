package integrations

import (
	"context"
	"fmt"
	"time"

	"github.com/getstoop/stoop/internal/dbgen"
)

// The end of a bot's membership (a removal, or the space being deleted)
// cascades a bot token's bound but not the token. The sweep deletes
// those. A bot left with no credential stays active.

// SweepOrphanBotTokens deletes the bot tokens that name no membership
// of their bot's, and reports how many. Each is bound to the membership
// it was minted under, and that row's end (a removal, or the space being
// deleted) takes the bound with it in the same transaction, so such a
// token has already stopped; this deletes it, as the clean-up after a
// removal does, for when that did not run, by the same rule
// (BotIdentities.DeleteDeadTokens).
func (s *Service) SweepOrphanBotTokens(ctx context.Context) (int, error) {
	if s.bots == nil {
		return 0, nil
	}
	return s.bots.SweepDeadTokens(ctx)
}

// SweepDeliveries removes finished deliveries older than retention.
func (s *Service) SweepDeliveries(ctx context.Context, retention time.Duration) (int64, error) {
	if retention <= 0 {
		return 0, nil
	}
	n, err := s.q.SweepFinishedDeliveries(ctx, s.now().Add(-retention))
	if err != nil {
		return 0, fmt.Errorf("sweep deliveries: %w", err)
	}
	return n, nil
}

// lostAfter is how old an unfinished delivery must be before the sweep
// asks about its job: a younger one may simply not have run yet.
const lostAfter = 5 * time.Minute

// SweepLostDeliveries finishes unfinished deliveries whose job is
// discarded or gone, or that never got one, as dead with the reason, and
// reports how many.
func (s *Service) SweepLostDeliveries(ctx context.Context) (int64, error) {
	if s.jobs == nil {
		return 0, nil
	}
	rows, err := s.q.ListUnfinishedDeliveriesBefore(ctx, s.now().Add(-lostAfter))
	if err != nil {
		return 0, fmt.Errorf("list unfinished deliveries: %w", err)
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		if row.JobID != nil {
			ids = append(ids, *row.JobID)
		}
	}
	statuses, err := s.jobs.JobStatuses(ctx, ids)
	if err != nil {
		return 0, err
	}
	var finished int64
	for _, row := range rows {
		reason, lost := lostReason(row.JobID, statuses)
		if !lost {
			continue
		}
		count, err := s.q.FinishLostDelivery(ctx, dbgen.FinishLostDeliveryParams{ID: row.ID, Now: s.now(), Error: reason})
		if err != nil {
			return finished, fmt.Errorf("finish lost delivery: %w", err)
		}
		finished += count
	}
	return finished, nil
}

// lostReason says why a delivery's job will never finish it, or false
// while the job may still.
func lostReason(jobID *string, statuses map[string]JobStatus) (string, bool) {
	if jobID == nil {
		return "no job was queued for it", true
	}
	status, found := statuses[*jobID]
	switch {
	case !found:
		return "its job is gone", true
	case !status.Discarded:
		return "", false
	case status.Error != "":
		return "its job was discarded: " + status.Error, true
	default:
		return "its job was discarded", true
	}
}

// SweepIntegrationsKind is the job kind internal/app registers for the
// integrations sweeps: dead bot tokens and old or lost deliveries.
const SweepIntegrationsKind = "sweep_integrations"
