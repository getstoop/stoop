package db_test

import (
	"context"
	"os"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The bot_announcements_reports migration gives an incoming webhook into
// an announcement channel messages.post_announcements and leaves one into
// an ordinary channel as it was; drops a bot's waiting reminders, whose
// tokens 00092 revoked, and keeps a person's; and records a bot token on
// a reminder so that revoking the token takes the reminder with it.
func TestBotAnnouncementsReportsMigration(t *testing.T) {
	version := migrationVersion(t, "bot_announcements_reports")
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
	casey := row(`INSERT INTO users (id, username, role) VALUES (gen_random_uuid(), 'casey', 'admin') RETURNING id`)
	bot := row(`INSERT INTO users (id, username, role, kind, created_by) VALUES (gen_random_uuid(), 'uptime', 'member', 'bot', $1) RETURNING id`, casey)
	space := row(`INSERT INTO spaces (id, name, owner_id) VALUES (gen_random_uuid(), 'Porch', $1) RETURNING id`, casey)
	channel := func(name, policy string) string {
		return row(`INSERT INTO channels (id, space_id, name, post_policy) VALUES (gen_random_uuid(), $1, $2, $3) RETURNING id`, space, name, policy)
	}
	news, general := channel("news", "admins"), channel("general", "everyone")
	hook := func(channelID, hash string) string {
		credential := row(`INSERT INTO credentials (id, holder_id, kind, token_hash, grants, bounded)
			VALUES (gen_random_uuid(), $1, 'incoming_hook', $2, '{messages.post}', true) RETURNING id`, bot, []byte(hash))
		row(`INSERT INTO incoming_webhooks (id, space_id, channel_id, bot_user_id, credential_id, name, created_by)
			VALUES (gen_random_uuid(), $1, $2, $3, $4, 'hook', $5) RETURNING id`, space, channelID, bot, credential, casey)
		return credential
	}
	intoNews, intoGeneral := hook(news, "news-hook"), hook(general, "general-hook")
	const waiting = `INSERT INTO reminders (id, channel_id, user_id, content, remind_at) VALUES (gen_random_uuid(), $1, $2, $3, now()) RETURNING id`
	row(waiting, general, bot, "the bot's")
	row(waiting, general, casey, "casey's")

	if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
		t.Fatal(err)
	}
	grants := func(credential string) []string {
		t.Helper()
		var out []string
		if err := pool.QueryRow(ctx, `SELECT grants FROM credentials WHERE id = $1`, credential).Scan(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	if got := grants(intoNews); !slices.Equal(got, []string{"messages.post", "messages.post_announcements"}) {
		t.Errorf("the hook into the announcement channel carries %v", got)
	}
	if got := grants(intoGeneral); !slices.Equal(got, []string{"messages.post"}) {
		t.Errorf("the hook into the ordinary channel carries %v", got)
	}
	var left []string
	rows, err := pool.Query(ctx, `SELECT content FROM reminders ORDER BY content`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var content string
		if err := rows.Scan(&content); err != nil {
			t.Fatal(err)
		}
		left = append(left, content)
	}
	if !slices.Equal(left, []string{"casey's"}) {
		t.Errorf("reminders after the migration = %v, want casey's alone", left)
	}

	// A reminder a token set goes with the token.
	token := row(`INSERT INTO credentials (id, holder_id, kind, token_hash, grants, bounded)
		VALUES (gen_random_uuid(), $1, 'bot_token', 'token', '{messages.post}', true) RETURNING id`, bot)
	row(`INSERT INTO reminders (id, channel_id, user_id, content, remind_at, credential_id)
		VALUES (gen_random_uuid(), $1, $2, 'the token''s', now(), $3) RETURNING id`, general, bot, token)
	if _, err := pool.Exec(ctx, `DELETE FROM credentials WHERE id = $1`, token); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM reminders WHERE content = 'the token''s'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Error("revoking the token left the reminder it set")
	}

	// Down takes the grant back off and the column away.
	if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
		t.Fatal(err)
	}
	if got := grants(intoNews); !slices.Equal(got, []string{"messages.post"}) {
		t.Errorf("after Down the hook carries %v", got)
	}
}
