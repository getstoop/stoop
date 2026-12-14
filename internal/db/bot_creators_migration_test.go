package db_test

import (
	"context"
	"database/sql"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// botCreatorsAccount is one users row from before migration 00093.
type botCreatorsAccount struct {
	name, role, kind, created string
	deactivated, owner        bool
}

// botCreatorsBefore is a database at migration 92 holding the given
// accounts, each bot with one credential.
func botCreatorsBefore(t *testing.T, accounts []botCreatorsAccount) (*pgxpool.Pool, *sql.DB) {
	t.Helper()
	pool := dbtest.New(t)
	ctx := context.Background()
	sqlDB := stdlib.OpenDBFromPool(pool)
	t.Cleanup(func() { _ = sqlDB.Close() })
	goose.SetBaseFS(os.DirFS("."))
	t.Cleanup(func() { goose.SetBaseFS(nil) })
	if err := goose.DownToContext(ctx, sqlDB, "migrations", 92); err != nil {
		t.Fatal(err)
	}
	for _, account := range accounts {
		var deactivated any
		if account.deactivated {
			deactivated = "2026-06-01"
		}
		if _, err := pool.Exec(ctx,
			`INSERT INTO users (id, username, role, kind, created_at, deactivated_at, is_owner)
			 VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
			account.name, account.role, account.kind, account.created, deactivated, account.owner); err != nil {
			t.Fatalf("add %s: %v", account.name, err)
		}
		if account.kind != "bot" {
			continue
		}
		if _, err := pool.Exec(ctx,
			`INSERT INTO credentials (id, holder_id, kind, token_hash, name, grants)
			 SELECT gen_random_uuid(), id, 'bot_token', sha256(username::bytea), 'probe', '{messages.post}' FROM users WHERE username = $1`,
			account.name); err != nil {
			t.Fatalf("add %s's token: %v", account.name, err)
		}
	}
	return pool, sqlDB
}

// botAfter is what 00093 left of a bot: its creator's username, whether
// it is deactivated, and how many credentials it holds.
func botAfter(t *testing.T, pool *pgxpool.Pool, name string) (creator string, deactivated bool, credentials int) {
	t.Helper()
	if err := pool.QueryRow(context.Background(),
		`SELECT creator.username, bot.deactivated_at IS NOT NULL,
		        (SELECT count(*) FROM credentials WHERE holder_id = bot.id)
		 FROM users bot JOIN users creator ON creator.id = bot.created_by
		 WHERE bot.username = $1`, name).Scan(&creator, &deactivated, &credentials); err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	return creator, deactivated, credentials
}

// With an owner, every bot is theirs, a deactivated one included, and
// nothing else about the bots changes. The schema then requires a
// creator of every bot and the floor is the migration's own number.
func TestBotCreatorsMigrationGivesBotsToTheOwner(t *testing.T) {
	pool, sqlDB := botCreatorsBefore(t, []botCreatorsAccount{
		{name: "ada", role: "admin", kind: "person", created: "2026-01-01"},
		{name: "casey", role: "admin", kind: "person", created: "2026-01-02", owner: true},
		{name: "uptime", role: "member", kind: "bot", created: "2026-02-01"},
		{name: "retired", role: "member", kind: "bot", created: "2026-02-02", deactivated: true},
	})
	ctx := context.Background()
	// To 00093 itself: a later contract migration raises the floor again.
	if err := goose.UpToContext(ctx, sqlDB, "migrations", 93); err != nil {
		t.Fatal(err)
	}
	if creator, deactivated, credentials := botAfter(t, pool, "uptime"); creator != "casey" || deactivated || credentials != 1 {
		t.Errorf("uptime: creator %s, deactivated %v, %d credentials; want casey's, active, its token kept", creator, deactivated, credentials)
	}
	if creator, deactivated, credentials := botAfter(t, pool, "retired"); creator != "casey" || !deactivated || credentials != 1 {
		t.Errorf("retired: creator %s, deactivated %v, %d credentials; want casey's and as it was", creator, deactivated, credentials)
	}
	var people int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM users WHERE kind = 'person' AND created_by IS NOT NULL`).Scan(&people); err != nil {
		t.Fatal(err)
	}
	if people != 0 {
		t.Errorf("%d people were given a creator", people)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO users (id, username, role, kind) VALUES (gen_random_uuid(), 'orphan', 'member', 'bot')`); err == nil {
		t.Error("the schema accepted a bot without a creator")
	}
	if _, err := pool.Exec(ctx, `DELETE FROM users WHERE username = 'casey'`); err == nil {
		t.Error("the schema let a creator's row be deleted")
	}
	var floor int64
	if err := pool.QueryRow(ctx, `SELECT min_migration FROM schema_floor`).Scan(&floor); err != nil {
		t.Fatal(err)
	}
	if floor != 93 {
		t.Errorf("floor after 00093 = %d, want 93", floor)
	}

	// Who runs: an active bot of an active creator, and not once either
	// is deactivated.
	running := func(name string) bool {
		var runs bool
		if err := pool.QueryRow(ctx,
			`SELECT EXISTS (SELECT 1 FROM running_accounts r JOIN users u ON u.id = r.id WHERE u.username = $1)`, name).Scan(&runs); err != nil {
			t.Fatal(err)
		}
		return runs
	}
	if !running("uptime") || running("retired") || !running("ada") {
		t.Errorf("running: uptime %v, retired %v, ada %v; want true, false, true", running("uptime"), running("retired"), running("ada"))
	}
	if _, err := pool.Exec(ctx, `UPDATE users SET is_owner = false WHERE username = 'casey'`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE users SET deactivated_at = now() WHERE username = 'casey'`); err != nil {
		t.Fatal(err)
	}
	if running("uptime") || running("casey") {
		t.Errorf("with casey deactivated: uptime runs %v, casey runs %v; want neither", running("uptime"), running("casey"))
	}

	// Down puts the schema and the floor back.
	if err := goose.DownToContext(ctx, sqlDB, "migrations", 92); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT min_migration FROM schema_floor`).Scan(&floor); err != nil {
		t.Fatal(err)
	}
	if floor != 91 {
		t.Errorf("floor after 00093's Down = %d, want 91", floor)
	}
}

// Without an owner the bots go to the longest-standing active admin:
// not an older admin who is deactivated, an older member, or a newer
// admin.
func TestBotCreatorsMigrationWithoutAnOwner(t *testing.T) {
	pool, sqlDB := botCreatorsBefore(t, []botCreatorsAccount{
		{name: "mia", role: "member", kind: "person", created: "2026-01-01"},
		{name: "gone", role: "admin", kind: "person", created: "2026-01-02", deactivated: true},
		{name: "ada", role: "admin", kind: "person", created: "2026-01-03"},
		{name: "bea", role: "admin", kind: "person", created: "2026-01-04"},
		{name: "uptime", role: "member", kind: "bot", created: "2026-02-01"},
		{name: "retired", role: "member", kind: "bot", created: "2026-02-02", deactivated: true},
	})
	if err := goose.UpContext(context.Background(), sqlDB, "migrations"); err != nil {
		t.Fatal(err)
	}
	if creator, deactivated, credentials := botAfter(t, pool, "uptime"); creator != "ada" || deactivated || credentials != 1 {
		t.Errorf("uptime: creator %s, deactivated %v, %d credentials; want ada's, active, its token kept", creator, deactivated, credentials)
	}
	if creator, deactivated, _ := botAfter(t, pool, "retired"); creator != "ada" || !deactivated {
		t.Errorf("retired: creator %s, deactivated %v; want ada's and still deactivated", creator, deactivated)
	}
}

// With no active admin the bots are deactivated, their credentials
// revoked, and recorded under the longest-standing admin of any state.
func TestBotCreatorsMigrationWithoutAnActiveAdmin(t *testing.T) {
	pool, sqlDB := botCreatorsBefore(t, []botCreatorsAccount{
		{name: "mia", role: "member", kind: "person", created: "2026-01-01"},
		{name: "gone", role: "admin", kind: "person", created: "2026-01-02", deactivated: true},
		{name: "later", role: "admin", kind: "person", created: "2026-01-03", deactivated: true},
		{name: "uptime", role: "member", kind: "bot", created: "2026-02-01"},
	})
	if err := goose.UpContext(context.Background(), sqlDB, "migrations"); err != nil {
		t.Fatal(err)
	}
	if creator, deactivated, credentials := botAfter(t, pool, "uptime"); creator != "gone" || !deactivated || credentials != 0 {
		t.Errorf("uptime: creator %s, deactivated %v, %d credentials; want gone's, deactivated, none", creator, deactivated, credentials)
	}
}

// Bots and no admin of any state: the migration stops and says what to
// do, changing nothing. A server with no bots has nothing to assign.
func TestBotCreatorsMigrationWithoutAnyAdmin(t *testing.T) {
	pool, sqlDB := botCreatorsBefore(t, []botCreatorsAccount{
		{name: "mia", role: "member", kind: "person", created: "2026-01-01"},
		{name: "uptime", role: "member", kind: "bot", created: "2026-02-01"},
	})
	ctx := context.Background()
	err := goose.UpContext(ctx, sqlDB, "migrations")
	if err == nil || !strings.Contains(err.Error(), "stoop admin promote") {
		t.Fatalf("migrating bots with no admin: %v, want a refusal naming stoop admin promote", err)
	}
	var credentials int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM credentials`).Scan(&credentials); err != nil {
		t.Fatal(err)
	}
	if credentials != 1 {
		t.Errorf("the refused migration left %d credentials, want the bot's one", credentials)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM credentials; DELETE FROM users WHERE kind = 'bot'`); err != nil {
		t.Fatal(err)
	}
	if err := goose.UpContext(ctx, sqlDB, "migrations"); err != nil {
		t.Fatalf("migrating a server with no bots and no admin: %v", err)
	}
}
