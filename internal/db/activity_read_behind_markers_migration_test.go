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

// The activity_read_behind_markers migration reads the unread items a
// marker has passed, of every kind, by the rules MarkChannelActivityRead
// and MarkThreadActivityRead had when it was written: a channel's marker reads what its
// timeline shows but a thread_reply (anything in a direct message), a
// thread's marker the replies in it. Every other item stays as it was.
func TestActivityReadBehindMarkersMigration(t *testing.T) {
	version := migrationVersion(t, "activity_read_behind_markers")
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

	// Message ids in the order they were sent.
	seq := 0
	message := func(channelID string, threadRootID any) string {
		t.Helper()
		seq++
		id := fmt.Sprintf("00000000-0000-7000-8000-%012d", seq)
		exec(`INSERT INTO messages (id, channel_id, author_id, content, seq, in_channel, thread_root_id)
			VALUES ($1, $2, $3, 'hi', $4, $5, $6)`, id, channelID, ada, seq, threadRootID == nil, threadRootID)
		return id
	}
	alsoSent := func(threadRootID string) string {
		t.Helper()
		seq++
		id := fmt.Sprintf("00000000-0000-7000-8000-%012d", seq)
		exec(`INSERT INTO messages (id, channel_id, author_id, content, seq, in_channel, thread_root_id)
			VALUES ($1, $2, $3, 'hi', $4, true, $5)`, id, channel, ada, seq, threadRootID)
		return id
	}
	item := func(kind string, spaceID any, channelID, messageID string) string {
		t.Helper()
		return row(`INSERT INTO activity_items (id, user_id, kind, space_id, channel_id, message_id, actor_id)
			VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6) RETURNING id`, bea, kind, spaceID, channelID, messageID, ada)
	}

	root := message(channel, nil)
	mentionBehind := item("mention", space, channel, message(channel, nil))
	replyBehindThread := item("mention", space, channel, message(channel, root))
	threadReplyBehind := item("thread_reply", space, channel, message(channel, root))
	threadMarker := message(channel, root)
	replyPastThread := item("reply", space, channel, message(channel, root))
	alsoSentMention := item("mention", space, channel, alsoSent(root))
	alsoSentThreadReply := item("thread_reply", space, channel, alsoSent(root))
	channelMarker := message(channel, nil)
	mentionPast := item("mention", space, channel, message(channel, nil))

	dmRoot := message(dm, nil)
	dmItem := item("dm", nil, dm, dmRoot)
	dmThreadMention := item("mention", nil, dm, message(dm, dmRoot))
	dmMarker := message(dm, nil)

	exec(`INSERT INTO channel_reads (user_id, channel_id, last_read_message_id) VALUES ($1, $2, $3), ($1, $4, $5)`,
		bea, channel, channelMarker, dm, dmMarker)
	exec(`INSERT INTO thread_reads (user_id, root_message_id, last_read_message_id) VALUES ($1, $2, $3)`,
		bea, root, threadMarker)

	if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
		t.Fatal(err)
	}
	for _, want := range []struct {
		name string
		id   string
		read bool
	}{
		{"a mention behind the channel's marker", mentionBehind, true},
		{"a mention in a thread behind its marker", replyBehindThread, true},
		{"a thread_reply behind the thread's marker", threadReplyBehind, true},
		{"a reply in a thread past its marker, behind the channel's", replyPastThread, false},
		{"a mention also sent to the channel, behind the channel's marker", alsoSentMention, true},
		{"a thread_reply also sent to the channel, behind the channel's marker alone", alsoSentThreadReply, false},
		{"a mention past the channel's marker", mentionPast, false},
		{"a dm item behind the conversation's marker", dmItem, true},
		{"a mention in a direct message's thread behind the conversation's marker", dmThreadMention, true},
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
