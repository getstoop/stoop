package chat

import (
	"context"
	"encoding/json"
	"time"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
	"github.com/jackc/pgx/v5"
)

type appVersion struct {
	Revision int32     `json:"revision"`
	Title    string    `json:"title"`
	By       string    `json:"by"`
	Saved    time.Time `json:"saved"`
}

func (s *Service) appHistory(ctx context.Context, space, id string) ([]appVersion, error) {
	rows, err := s.pool.Query(ctx, `SELECT revision,title,saved_by,saved_at FROM space_app_versions
 WHERE space_id=$1 AND app_id=$2 ORDER BY revision DESC LIMIT 10`, space, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[appVersion])
}

func (s *Service) restoreDraft(ctx context.Context, space, user string, desk *studioDesk, window *studioWindow, version int32, rewind bool) (studioDraft, error) {
	draft := studioDraft{owner: user, space: space, id: window.ID, design: desk.design(), layout: desk.Layout, base: window.Source}
	var state json.RawMessage
	err := s.pool.QueryRow(ctx, `SELECT title,source,state FROM space_app_versions
 WHERE space_id=$1 AND app_id=$2 AND revision=$3`, space, window.ID, version).Scan(&draft.title, &draft.source, &state)
	if err != nil {
		return draft, creationInvalid("choose a saved version of this app")
	}
	if rewind {
		draft.rewind = state
		draft.rewindRevision = window.Revision
	}
	return draft, nil
}

// Store the last live program and data in the same transaction as the swap.
// The previous program remains available if either statement fails.
func (s *Service) saveStudio(ctx context.Context, space, user, who string, rev int32, desk studioDesk, previous *studioWindow, changes []spaceChange) (bool, error) {
	// Chat belongs to the live app ID. A restore swaps the program and
	// optionally game data, never the channel or its messages.
	var bind []studioWindow
	for i := range desk.Windows {
		window := &desk.Windows[i]
		if window.ChatID == "" {
			window.ChatID = rowid.New()
			bind = append(bind, *window)
		} else if previous != nil && window.ID == previous.ID && window.Title != previous.Title {
			bind = append(bind, *window)
		}
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	tag, err := tx.Exec(ctx, `INSERT INTO space_desktops(space_id,revision,document)
 SELECT $1::uuid,$2::int+1,$3::jsonb WHERE EXISTS
 (SELECT 1 FROM space_members WHERE space_id=$1 AND user_id=$4)
 AND ($2::int=0 OR EXISTS(SELECT 1 FROM space_desktops WHERE space_id=$1 AND revision=$2))
 ON CONFLICT (space_id) DO UPDATE SET revision=EXCLUDED.revision,document=EXCLUDED.document
 WHERE space_desktops.revision=$2`, space, rev, desk, user)
	if err != nil || tag.RowsAffected() == 0 {
		return false, err
	}
	if previous != nil {
		_, err = tx.Exec(ctx, `INSERT INTO space_app_versions(space_id,app_id,revision,title,source,state,saved_by)
   VALUES($1,$2,$3,$4,$5,$6,$7)`, space, previous.ID, previous.Revision, previous.Title, previous.Source, previous.State, who)
		if err != nil {
			return false, err
		}
		_, err = tx.Exec(ctx, `DELETE FROM space_app_versions WHERE space_id=$1 AND app_id=$2 AND revision IN
  (SELECT revision FROM space_app_versions WHERE space_id=$1 AND app_id=$2 ORDER BY revision DESC OFFSET 10)`, space, previous.ID)
		if err != nil {
			return false, err
		}
	}
	queries := s.q.WithTx(tx)
	var broadcast []*realtimev1.ServerEvent
	for _, window := range bind {
		if _, err = tx.Exec(ctx, "SELECT bind_app_chat($1,$2,$3)", space, window.ChatID, window.Title); err != nil {
			return false, err
		}
		channel, err := queries.GetChannel(ctx, window.ChatID)
		if err != nil {
			return false, err
		}
		ev := &realtimev1.ServerEvent{}
		if previous != nil && previous.ChatID == window.ChatID {
			ev.Payload = &realtimev1.ServerEvent_ChannelUpdated{ChannelUpdated: toProtoChannel(channel)}
		} else {
			ev.Payload = &realtimev1.ServerEvent_ChannelCreated{ChannelCreated: toProtoChannel(channel)}
		}
		broadcast = append(broadcast, ev)
	}
	for _, change := range changes {
		if err := writeChange(ctx, queries, space, user, change); err != nil {
			return false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	for _, ev := range broadcast {
		s.bus.Publish(events.SpaceTopic(space), events.Stamp(ev))
	}
	return true, nil
}
