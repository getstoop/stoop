package chat

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

type creationRecord struct {
	title, source, editor string
	revision, version     int32
	state                 json.RawMessage
}

type creationDraft struct {
	creationRecord
	id, owner, channel, message string
	preview                     json.RawMessage
}

func (s *Service) creationRevisions(ctx context.Context, ids []string) (map[string]int32, error) {
	if s.maker == nil || len(ids) == 0 {
		return nil, nil
	}
	rows, err := s.pool.Query(ctx, "SELECT message_id::text,revision FROM message_creations WHERE message_id = ANY($1::uuid[])", ids)
	if err != nil {
		return nil, fmt.Errorf("read creation revisions: %w", err)
	}
	defer rows.Close()
	found := map[string]int32{}
	for rows.Next() {
		var id string
		var rev int32
		if err := rows.Scan(&id, &rev); err != nil {
			return nil, err
		}
		found[id] = rev
	}
	return found, rows.Err()
}

func (s *Service) readCreation(ctx context.Context, channelID, messageID string, previous bool) (creationRecord, error) {
	var record creationRecord
	err := s.pool.QueryRow(ctx, `SELECT v.title,v.program,v.editor_id::text,c.revision,c.version,c.state
 FROM message_creations c JOIN messages m ON m.id=c.message_id
 JOIN creation_versions v ON v.message_id=c.message_id AND v.version=c.version - $3::int
 WHERE m.id=$1 AND m.channel_id=$2 AND m.deleted_at IS NULL`, messageID, channelID, boolOffset(previous)).
		Scan(&record.title, &record.source, &record.editor, &record.revision, &record.version, &record.state)
	if errors.Is(err, pgx.ErrNoRows) {
		return record, errMessageNotFound()
	}
	return record, err
}

func boolOffset(previous bool) int {
	if previous {
		return 1
	}
	return 0
}

// Called under the channel lock, after any model work and before commit.
// A change of policy or membership invalidates the action.
func creationAccessHeld(ctx context.Context, tx pgx.Tx, channelID string) error {
	var ok bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM channels c
 JOIN space_members s ON s.space_id=c.space_id AND s.user_id=$2
 WHERE c.id=$1 AND c.post_policy<>$3 AND (NOT c.private OR EXISTS
 (SELECT 1 FROM channel_members cm WHERE cm.channel_id=c.id AND cm.user_id=$2)))`,
		channelID, authctx.UserID(ctx), postPolicyAdmins).Scan(&ok)
	if err != nil {
		return err
	}
	if !ok {
		return errChannelNotFound()
	}
	return nil
}

func (d creationDraft) insert(ctx context.Context, tx pgx.Tx, id string) error {
	if err := creationAccessHeld(ctx, tx, d.channel); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO message_creations(message_id,draft_id,state) VALUES($1,$2,$3)`, id, d.id, d.state); err != nil {
		return err
	}
	return d.writeVersion(ctx, tx, id, 1)
}

func (c creationRecord) writeVersion(ctx context.Context, tx pgx.Tx, id string, version int32) error {
	_, err := tx.Exec(ctx, `INSERT INTO creation_versions(message_id,version,title,program,editor_id) VALUES($1,$2,$3,$4,$5)`,
		id, version, c.title, c.source, authctx.UserID(ctx))
	return err
}

func creationConflict() error {
	return connect.NewError(connect.CodeAborted, errors.New("someone changed this creation. Check the latest version and try again"))
}

// The program has already run on the snapshot. A conditional write makes
// a duplicate tap, stale revision or intervening delete harmless.
func (s *Service) commitCreation(ctx context.Context, ch dbgen.Channel, id string, record creationRecord, edit bool) (*chatv1.Message, error) {
	var seq int64
	err := s.inTxWith(ctx, func(tx pgx.Tx, qtx *dbgen.Queries) error {
		var err error
		if seq, err = stampMessage(ctx, qtx, ch.ID, id); err != nil {
			return err
		}
		if err := creationAccessHeld(ctx, tx, ch.ID); err != nil {
			return err
		}
		if _, err := liveMessage(ctx, qtx, id); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE message_creations SET state=$1, revision=revision+1, version=version+$2::int
      WHERE message_id=$3 AND revision=$4 AND version=$5`, record.state, boolOffset(edit), id, record.revision, record.version)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return creationConflict()
		}
		if edit {
			return record.writeVersion(ctx, tx, id, record.version+1)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	msg, err := s.loadMessage(ctx, id, spaceOf(ch))
	if err != nil {
		slog.Warn("creation saved but reload failed", "message_id", id, "err", err)
		return nil, nil
	}
	msg.Seq = seq
	s.publishChannel(ctx, ch, events.Stamp(&realtimev1.ServerEvent{CreationOnly: true, Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: msg}}))
	return msg, nil
}
