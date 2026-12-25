package chat

import (
	"context"
	"fmt"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// heldActivityQuery is every activity item a person holds, read or not,
// newest first, with GetPendingActivityItem's columns: what renders it.
const heldActivityQuery = `
SELECT a.id, a.user_id, a.kind, a.space_id, a.channel_id, a.message_id, a.actor_id, a.created_at, a.read_at,
    a.report_id, a.user_report_id,
    m.content, COALESCE(m.kind, 0)::smallint, m.data, m.thread_root_id, COALESCE(m.in_channel, false),
    COALESCE((SELECT f.file_id::text FROM message_attachments f WHERE f.message_id = m.id ORDER BY f.position LIMIT 1), '')::text,
    (a.report_id IS NULL AND a.user_report_id IS NULL
        AND (EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = a.user_id AND cm.channel_id = a.channel_id)
            OR EXISTS (SELECT 1 FROM space_mutes sm WHERE sm.user_id = a.user_id AND sm.space_id = a.space_id)
            OR EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.user_id = a.user_id AND tm.root_message_id = m.thread_root_id)))::bool,
    rp.snapshot_text, COALESCE(rp.snapshot_files[1], '')::text
FROM activity_items a
LEFT JOIN messages m ON m.id = a.message_id
LEFT JOIN message_reports rp ON rp.id = a.report_id
WHERE a.user_id = $1
ORDER BY a.id DESC`

// HeldActivity is the caller's activity items, newest first, read from
// the table and rendered as push and the live events render them: every
// kind, direct messages, reports and muted places included, read or not.
// For tests about the items themselves rather than the Activity
// sidebar's cards (ListActivityCards).
func (s *Service) HeldActivity(ctx context.Context) ([]*chatv1.ActivityItem, error) {
	rows, err := s.pool.Query(ctx, heldActivityQuery, authctx.UserID(ctx))
	if err != nil {
		return nil, fmt.Errorf("held activity: %w", err)
	}
	defer rows.Close()
	var held []activityRow
	for rows.Next() {
		var row activityRow
		item := &row.ActivityItem
		if err := rows.Scan(&item.ID, &item.UserID, &item.Kind, &item.SpaceID, &item.ChannelID, &item.MessageID,
			&item.ActorID, &item.CreatedAt, &item.ReadAt, &item.ReportID, &item.UserReportID,
			&row.MessageContent, &row.MessageKind, &row.MessageData, &row.MessageThreadRootID, &row.MessageInChannel, &row.MessageFirstFileID,
			&row.Muted, &row.ReportText, &row.ReportFirstFile); err != nil {
			return nil, fmt.Errorf("held activity: %w", err)
		}
		held = append(held, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("held activity: %w", err)
	}
	return s.renderActivity(ctx, held)
}

// UnreadActivity counts the items not yet read.
func UnreadActivity(items []*chatv1.ActivityItem) int32 {
	var unread int32
	for _, item := range items {
		if item.ReadAt == nil {
			unread++
		}
	}
	return unread
}
