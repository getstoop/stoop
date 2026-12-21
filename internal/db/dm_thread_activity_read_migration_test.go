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

// The dm_thread_activity_read migration reads every unread item about a
// reply in a thread in a direct message, of any kind, and nothing else:
// a conversation's timeline items and every item in a space stay as
// they were.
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
	dmThreadReply := item("thread_reply", nil, dm, message(dm, dmRoot, false))
	dmAlsoSent := item("dm", nil, dm, message(dm, dmRoot, true))
	root := message(channel, nil, true)
	spaceMention := item("mention", space, channel, root)
	spaceThreadReply := item("thread_reply", space, channel, message(channel, root, false))
	spaceThreadMention := item("mention", space, channel, message(channel, root, false))

	if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
		t.Fatal(err)
	}
	for _, want := range []struct {
		name string
		id   string
		read bool
	}{
		{"a dm item in a conversation's timeline", dmTimeline, false},
		{"a mention in a conversation's thread", dmThreadMention, true},
		{"a dm item on a reply only in a conversation's thread", dmThreadDM, true},
		{"a thread_reply in a conversation's thread", dmThreadReply, true},
		{"a dm item on a reply also sent to the conversation", dmAlsoSent, true},
		{"a mention in a space's channel", spaceMention, false},
		{"a thread_reply in a space's thread", spaceThreadReply, false},
		{"a mention in a space's thread", spaceThreadMention, false},
	} {
		var read bool
		if err := pool.QueryRow(ctx, `SELECT read_at IS NOT NULL FROM activity_items WHERE id = $1`, want.id).Scan(&read); err != nil {
			t.Fatal(err)
		}
		if read != want.read {
			t.Errorf("%s: read = %v, want %v", want.name, read, want.read)
		}
	}
	if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
		t.Errorf("down: %v", err)
	}
}
