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

// The credentials_bounded_by_kind migration revokes a personal token
// still marked bounded, which would otherwise reach everything its holder
// does, keeps every other credential, drops credentials.bounded, gives a
// message.mentioned delivery that recorded no bot its hook's, and deletes
// a bot's reminder that records no token, keeping the rest.
func TestCredentialsBoundedByKindMigration(t *testing.T) {
	version := migrationVersion(t, "credentials_bounded_by_kind")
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
	credential := func(holder, kind, hash string, bounded bool) string {
		return row(`INSERT INTO credentials (id, holder_id, kind, token_hash, grants, bounded)
			VALUES (gen_random_uuid(), $1, $2, $3, '{messages.read}', $4) RETURNING id`, holder, kind, []byte(hash), bounded)
	}
	stale := credential(casey, "personal_token", "stale", true)
	kept := []string{
		credential(casey, "personal_token", "personal", false),
		credential(bot, "bot_token", "token", true),
		credential(bot, "incoming_hook", "hook", true),
	}

	space := row(`INSERT INTO spaces (id, name, owner_id) VALUES (gen_random_uuid(), 'Porch', $1) RETURNING id`, casey)
	hook := row(`INSERT INTO outgoing_webhooks (id, space_id, url, secret, event_types, name, created_by, mention_user_id)
		VALUES (gen_random_uuid(), $1, 'https://example.test', 'secret', '{message.mentioned,message.created}', 'hook', $2, $3) RETURNING id`,
		space, casey, bot)
	delivery := func(eventType string) string {
		return row(`INSERT INTO webhook_deliveries (id, webhook_id, event_type, sequence)
			VALUES (gen_random_uuid(), $1, $2, 1) RETURNING id`, hook, eventType)
	}
	mentioned, created := delivery("message.mentioned"), delivery("message.created")

	channel := row(`INSERT INTO channels (id, space_id, name) VALUES (gen_random_uuid(), $1, 'general') RETURNING id`, space)
	reminder := func(user, content string, credentialID any) string {
		return row(`INSERT INTO reminders (id, channel_id, user_id, content, remind_at, credential_id)
			VALUES (gen_random_uuid(), $1, $2, $3, now() + interval '1 hour', $4) RETURNING id`, channel, user, content, credentialID)
	}
	tokenless := reminder(bot, "no token", nil)
	keptReminders := []string{reminder(bot, "with its token", kept[1]), reminder(casey, "a person's", nil)}

	if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
		t.Fatal(err)
	}
	var left []string
	rows, err := pool.Query(ctx, `SELECT id::text FROM credentials`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		left = append(left, id)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	slices.Sort(left)
	slices.Sort(kept)
	if !slices.Equal(left, kept) || slices.Contains(left, stale) {
		t.Errorf("credentials after the migration = %v, want %v", left, kept)
	}
	var hasColumn bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM information_schema.columns
		WHERE table_name = 'credentials' AND column_name = 'bounded')`).Scan(&hasColumn); err != nil {
		t.Fatal(err)
	}
	if hasColumn {
		t.Error("credentials.bounded is still there")
	}
	mentionBot := func(id string) *string {
		var botID *string
		if err := pool.QueryRow(ctx, `SELECT mention_user_id::text FROM webhook_deliveries WHERE id = $1`, id).Scan(&botID); err != nil {
			t.Fatal(err)
		}
		return botID
	}
	if got := mentionBot(mentioned); got == nil || *got != bot {
		t.Errorf("the mention delivery records %v, want the hook's bot %s", got, bot)
	}
	if got := mentionBot(created); got != nil {
		t.Errorf("a message.created delivery records bot %s, want none", *got)
	}

	var reminders []string
	reminderRows, err := pool.Query(ctx, `SELECT id::text FROM reminders`)
	if err != nil {
		t.Fatal(err)
	}
	for reminderRows.Next() {
		var id string
		if err := reminderRows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		reminders = append(reminders, id)
	}
	if err := reminderRows.Err(); err != nil {
		t.Fatal(err)
	}
	slices.Sort(reminders)
	slices.Sort(keptReminders)
	if !slices.Equal(reminders, keptReminders) || slices.Contains(reminders, tokenless) {
		t.Errorf("reminders after the migration = %v, want %v", reminders, keptReminders)
	}
}
