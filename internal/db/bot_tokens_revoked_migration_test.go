package db_test

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The bot_tokens_revoked migration revokes every bot token, which had no
// space, and leaves the bots that held them active and their webhook
// credentials working. Its number is read from its file name, so a
// renumber is a rename.
func TestBotTokensRevokedMigration(t *testing.T) {
	version := migrationVersion(t, "bot_tokens_revoked")
	pool := dbtest.New(t)
	ctx := context.Background()
	sqlDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = sqlDB.Close() }()
	goose.SetBaseFS(os.DirFS("."))
	defer goose.SetBaseFS(nil)
	if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
		t.Fatal(err)
	}
	var botID, personID string
	for _, row := range []struct {
		id   *string
		name string
		kind string
	}{{&botID, "uptime", "bot"}, {&personID, "casey", "person"}} {
		if err := pool.QueryRow(ctx,
			`INSERT INTO users (id, username, role, kind) VALUES (gen_random_uuid(), $1, 'member', $2) RETURNING id`, row.name, row.kind,
		).Scan(row.id); err != nil {
			t.Fatal(err)
		}
	}
	for _, credential := range []struct{ holder, kind, hash, grants string }{
		{botID, "bot_token", "token-one", "{messages.read}"},
		{botID, "bot_token", "token-two", "{messages.post}"},
		{botID, "incoming_hook", "hook", "{messages.post}"},
		{personID, "personal_token", "personal", "{messages.read}"},
	} {
		if _, err := pool.Exec(ctx,
			`INSERT INTO credentials (id, holder_id, kind, token_hash, grants) VALUES (gen_random_uuid(), $1, $2, $3, $4)`,
			credential.holder, credential.kind, []byte(credential.hash), credential.grants,
		); err != nil {
			t.Fatal(err)
		}
	}
	// To this migration itself: a later one asks more of a bot's row.
	if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
		t.Fatal(err)
	}
	kinds := map[string]int{}
	rows, err := pool.Query(ctx, `SELECT kind, count(*) FROM credentials GROUP BY kind`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var kind string
		var count int
		if err := rows.Scan(&kind, &count); err != nil {
			t.Fatal(err)
		}
		kinds[kind] = count
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if kinds["bot_token"] != 0 || kinds["incoming_hook"] != 1 || kinds["personal_token"] != 1 {
		t.Errorf("credentials after the migration = %v", kinds)
	}
	var deactivated bool
	if err := pool.QueryRow(ctx, `SELECT deactivated_at IS NOT NULL FROM users WHERE id = $1`, botID).Scan(&deactivated); err != nil {
		t.Fatal(err)
	}
	if deactivated {
		t.Error("the migration deactivated the bot that held the tokens")
	}
}

// migrationVersion is the number of the one migration named NNNNN_name.sql.
func migrationVersion(t *testing.T, name string) int64 {
	t.Helper()
	files, err := filepath.Glob(filepath.Join("migrations", "*_"+name+".sql"))
	if err != nil || len(files) != 1 {
		t.Fatalf("migration %s: %v %v", name, files, err)
	}
	version, err := strconv.ParseInt(strings.SplitN(filepath.Base(files[0]), "_", 2)[0], 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	return version
}
