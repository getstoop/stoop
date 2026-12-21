package db_test

import (
	"context"
	"fmt"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The dm_thread_activity_read migration applies the new rules to a
// direct message's existing rows: an item about a reply sent only to a
// thread is read; one about a reply also sent to the conversation is
// read when the person's marker there has passed it and left otherwise;
// and the thread's marker crosses the leading run of shown replies the
// marker passed. A conversation's timeline items, and everything in a
// space, stay as they were.
func TestDMThreadActivityReadMigration(t *testing.T) {
	version := migrationVersion(t, "dm_thread_activity_read")
	pool := dbtest.New(t)
	ctx := context.Background()
	sqlDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = sqlDB.Close() }()
	goose.SetBaseFS(os.DirFS("."))
	defer goose.SetBaseFS(nil)
	if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
		t.Fatal(err)
	}
	row := func(query string, args ...any) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, query, args...).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	ada := row(`INSERT INTO users (id, username) VALUES (gen_random_uuid(), 'ada') RETURNING id`)
	bea := row(`INSERT INTO users (id, username) VALUES (gen_random_uuid(), 'bea') RETURNING id`)
	space := row(`INSERT INTO spaces (id, name, owner_id) VALUES (gen_random_uuid(), 'Porch', $1) RETURNING id`, ada)
	channel := row(`INSERT INTO channels (id, space_id, name) VALUES (gen_random_uuid(), $1, 'general') RETURNING id`, space)
	dm := row(`INSERT INTO channels (id, space_id, name, kind, dm_key) VALUES (gen_random_uuid(), NULL, '', 3, 'pair') RETURNING id`)

	seq := 0
	message := func(channelID string, threadRootID any, inChannel bool) string {
		t.Helper()
		seq++
		id := fmt.Sprintf("00000000-0000-7000-8000-%012d", seq)
		exec(`INSERT INTO messages (id, channel_id, author_id, content, seq, in_channel, thread_root_id)
			VALUES ($1, $2, $3, 'hi', $4, $5, $6)`, id, channelID, ada, seq, inChannel, threadRootID)
		return id
	}
	item := func(kind string, spaceID any, channelID, messageID string) string {
		t.Helper()
		return row(`INSERT INTO activity_items (id, user_id, kind, space_id, channel_id, message_id, actor_id)
			VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6) RETURNING id`, bea, kind, spaceID, channelID, messageID, ada)
	}

	dmRoot := message(dm, nil, true)
	dmTimeline := item("dm", nil, dm, dmRoot)
	dmThreadMention := item("mention", nil, dm, message(dm, dmRoot, false))
	dmThreadDM := item("dm", nil, dm, message(dm, dmRoot, false))
	shownRoot := message(dm, nil, true)
	shownFirst := message(dm, shownRoot, true)
	shownSeen := item("thread_reply", nil, dm, shownFirst)
	shownLast := message(dm, shownRoot, true)
	shownSeenDM := item("dm", nil, dm, shownLast)
	dmMarker := message(dm, nil, true)
	shownUnseen := item("dm", nil, dm, message(dm, shownRoot, true))
	root := message(channel, nil, true)
	spaceMention := item("mention", space, channel, root)
	spaceThreadReply := item("thread_reply", space, channel, message(channel, root, false))
	spaceAlsoSent := item("thread_reply", space, channel, message(channel, root, true))
	channelMarker := message(channel, nil, true)
	exec(`INSERT INTO channel_reads (user_id, channel_id, last_read_message_id) VALUES ($1, $2, $3), ($1, $4, $5)`,
		bea, dm, dmMarker, channel, channelMarker)

	if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
		t.Fatal(err)
	}
	for _, want := range []struct {
		name string
		id   string
		read bool
	}{
		{"a dm item in a conversation's timeline", dmTimeline, false},
		{"a mention on a reply only in a conversation's thread", dmThreadMention, true},
		{"a dm item on a reply only in a conversation's thread", dmThreadDM, true},
		{"a thread_reply on a reply also sent, before the marker", shownSeen, true},
		{"a dm item on a reply also sent, before the marker", shownSeenDM, true},
		{"a dm item on a reply also sent, after the marker", shownUnseen, false},
		{"a mention in a space's channel", spaceMention, false},
		{"a thread_reply in a space's thread", spaceThreadReply, false},
		{"a thread_reply on a reply also sent in a space, before the marker", spaceAlsoSent, false},
	} {
		var read bool
		if err := pool.QueryRow(ctx, `SELECT read_at IS NOT NULL FROM activity_items WHERE id = $1`, want.id).Scan(&read); err != nil {
			t.Fatal(err)
		}
		if read != want.read {
			t.Errorf("%s: read = %v, want %v", want.name, read, want.read)
		}
	}
	// The shown thread's marker crosses both shown replies the marker
	// passed; the thread whose first reply was kept in it, and the space's,
	// get none.
	markers := map[string]string{}
	rows, err := pool.Query(ctx, `SELECT root_message_id::text, last_read_message_id::text FROM thread_reads WHERE user_id = $1`, bea)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var rootID, marker string
		if err := rows.Scan(&rootID, &marker); err != nil {
			t.Fatal(err)
		}
		markers[rootID] = marker
	}
	rows.Close()
	if len(markers) != 1 || markers[shownRoot] != shownLast {
		t.Errorf("thread markers = %v, want only %s at %s", markers, shownRoot, shownLast)
	}
	// Run again, it changes nothing.
	if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
		t.Fatal(err)
	}
	if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
		t.Fatal(err)
	}
	var unread int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM activity_items WHERE user_id = $1 AND read_at IS NULL`, bea).Scan(&unread); err != nil {
		t.Fatal(err)
	}
	if unread != 5 {
		t.Errorf("after a second run %d items are unread, want the same 5", unread)
	}
	if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
		t.Errorf("down: %v", err)
	}
}
