package db_test

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// 00088 adds scheduled_events and scheduled_event_responses. An event
// has at most one place and an end after its start; deleting its voice
// room clears the place, and deleting its card or its channel takes the
// event and its answers. Its Down drops both tables and leaves the card,
// which the schema below it reads as a kind it does not know.
func TestScheduledEventsMigration(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	sqlDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = sqlDB.Close() }()
	goose.SetBaseFS(os.DirFS("."))
	defer goose.SetBaseFS(nil)

	var user string
	if err := pool.QueryRow(ctx, `INSERT INTO users (id, username) VALUES (gen_random_uuid(), 'ada') RETURNING id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	conversation := func(key string) string {
		var id string
		if err := pool.QueryRow(ctx,
			`INSERT INTO channels (id, space_id, name, kind, dm_key) VALUES (gen_random_uuid(), NULL, '', 3, $1) RETURNING id`, key).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	kept, deleted, room := conversation("kept"), conversation("deleted"), conversation("room")
	card := func(channel string, seq int) string {
		var id string
		if err := pool.QueryRow(ctx,
			`INSERT INTO messages (id, channel_id, author_id, content, seq, kind, data) VALUES (gen_random_uuid(), $1, $2, 'Movie night', $3, 10, '{}') RETURNING id`,
			channel, user, seq).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	inRoom, byCard, byChannel := card(kept, 1), card(kept, 2), card(deleted, 1)
	const event = `INSERT INTO scheduled_events (message_id, channel_id, starts_at, voice_channel_id, address) VALUES ($1, $2, now(), $3, $4)`
	for _, row := range [][4]any{{inRoom, kept, room, ""}, {byCard, kept, nil, "12 Porch Lane"}, {byChannel, deleted, nil, ""}} {
		if _, err := pool.Exec(ctx, event, row[0], row[1], row[2], row[3]); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO scheduled_event_responses (message_id, user_id, going) VALUES ($1, $2, true)`, row[0], user); err != nil {
			t.Fatal(err)
		}
	}
	count := func(table string) int {
		var rows int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM `+table).Scan(&rows); err != nil {
			t.Fatal(err)
		}
		return rows
	}

	// One answer a person, and an event's details, place and revision
	// start empty.
	if _, err := pool.Exec(ctx, `INSERT INTO scheduled_event_responses (message_id, user_id, going) VALUES ($1, $2, false)`, inRoom, user); err == nil {
		t.Error("the same person answered an event twice")
	}
	var details, link string
	var revision int
	if err := pool.QueryRow(ctx, `SELECT details, link, revision FROM scheduled_events WHERE message_id = $1`, byCard).Scan(&details, &link, &revision); err != nil {
		t.Fatal(err)
	}
	if details != "" || link != "" || revision != 0 {
		t.Errorf("defaults: details %q, link %q, revision %d; want empty and 0", details, link, revision)
	}
	for name, change := range map[string]string{
		"two places":              `address = 'x', link = 'https://example.com'`,
		"a room and an address":   `voice_channel_id = '` + room + `', address = 'x'`,
		"an end at its start":     `ends_at = starts_at`,
		"an end before its start": `ends_at = starts_at - interval '1 minute'`,
		"no start":                `starts_at = NULL`,
	} {
		if _, err := pool.Exec(ctx, `UPDATE scheduled_events SET `+change+` WHERE message_id = $1`, byChannel); err == nil {
			t.Errorf("an event with %s was stored", name)
		}
	}
	if _, err := pool.Exec(ctx, `UPDATE scheduled_events SET ends_at = starts_at + interval '1 minute', cancelled_at = now(), cancelled_by = $2 WHERE message_id = $1`, byChannel, user); err != nil {
		t.Errorf("an event with an end, cancelled: %v", err)
	}

	// The voice room goes: the place is cleared and the event stays.
	if _, err := pool.Exec(ctx, `DELETE FROM channels WHERE id = $1`, room); err != nil {
		t.Fatal(err)
	}
	var cleared bool
	if err := pool.QueryRow(ctx, `SELECT voice_channel_id IS NULL FROM scheduled_events WHERE message_id = $1`, inRoom).Scan(&cleared); err != nil {
		t.Fatal(err)
	}
	if !cleared {
		t.Error("an event still names a deleted voice room")
	}
	// The card goes, as the retention sweep removes it, and the channel.
	if _, err := pool.Exec(ctx, `DELETE FROM messages WHERE id = $1`, byCard); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM channels WHERE id = $1`, deleted); err != nil {
		t.Fatal(err)
	}
	if events, responses := count("scheduled_events"), count("scheduled_event_responses"); events != 1 || responses != 1 {
		t.Errorf("%d events and %d answers left, want the one whose card and channel stayed", events, responses)
	}
	var indexes int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM pg_indexes WHERE indexname IN ('scheduled_events_due', 'scheduled_events_by_channel')`).Scan(&indexes); err != nil {
		t.Fatal(err)
	}
	if indexes != 2 {
		t.Errorf("%d of the two indexes exist", indexes)
	}

	if err := goose.DownToContext(ctx, sqlDB, "migrations", 87); err != nil {
		t.Fatal(err)
	}
	var tables, cards int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM information_schema.tables WHERE table_name IN ('scheduled_events', 'scheduled_event_responses')`).Scan(&tables); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM message_with_reply WHERE kind = 10 AND content = 'Movie night'`).Scan(&cards); err != nil {
		t.Fatal(err)
	}
	if tables != 0 || cards != 1 {
		t.Errorf("after 00088's Down: %d event tables and %d cards through the view; want 0 and 1", tables, cards)
	}
	if err := goose.UpContext(ctx, sqlDB, "migrations"); err != nil {
		t.Fatal(err)
	}
	if events := count("scheduled_events"); events != 0 {
		t.Errorf("after going up again: %d events, want an empty table", events)
	}
}
