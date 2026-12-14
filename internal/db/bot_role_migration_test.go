package db_test

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// botRoleAccount is an account a 00091 test starts from, at 00090. They
// are made in the order given.
type botRoleAccount struct {
	name, role, kind string
	deactivated      bool
	owner            bool
}

// botRoleFixture migrates down to 00090 and fills it: each account, then
// each space with its members as "name:role", the first being its owner.
func botRoleFixture(t *testing.T, pool *pgxpool.Pool, accounts []botRoleAccount, spaces map[string][]string) {
	t.Helper()
	ctx := context.Background()
	for index, account := range accounts {
		var deactivated any
		if account.deactivated {
			deactivated = "2026-06-01"
		}
		if _, err := pool.Exec(ctx,
			`INSERT INTO users (id, username, role, kind, is_owner, deactivated_at, created_at)
			 VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, '2026-01-01'::timestamptz + make_interval(days => $6))`,
			account.name, account.role, account.kind, account.owner, deactivated, index); err != nil {
			t.Fatal(err)
		}
	}
	for space, members := range spaces {
		for index, member := range members {
			name, role, _ := strings.Cut(member, ":")
			if index == 0 {
				if _, err := pool.Exec(ctx,
					`INSERT INTO spaces (id, name, owner_id) SELECT gen_random_uuid(), $1, id FROM users WHERE username = $2`, space, name); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := pool.Exec(ctx,
				`INSERT INTO space_members (space_id, user_id, role)
				 SELECT s.id, u.id, $3 FROM spaces s, users u WHERE s.name = $1 AND u.username = $2`, space, name, role); err != nil {
				t.Fatal(err)
			}
		}
	}
}

// spaceRoles is a space's members as "name:role", by name, and its owner.
func spaceRoles(t *testing.T, pool *pgxpool.Pool, space string) (members string, owner string) {
	t.Helper()
	ctx := context.Background()
	if err := pool.QueryRow(ctx,
		`SELECT COALESCE(string_agg(u.username || ':' || m.role, ' ' ORDER BY u.username), '')
		 FROM space_members m JOIN users u ON u.id = m.user_id JOIN spaces s ON s.id = m.space_id
		 WHERE s.name = $1`, space).Scan(&members); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx,
		`SELECT u.username FROM spaces s JOIN users u ON u.id = s.owner_id WHERE s.name = $1`, space).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	return members, owner
}

// Migration 00091 gives every bot's membership the Bot role, a
// deactivated bot's included, hands a space a bot owned to the server's
// owner, and ties the role to the account's kind from then on.
func TestBotRoleMigration(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	sqlDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = sqlDB.Close() }()
	goose.SetBaseFS(os.DirFS("."))
	defer goose.SetBaseFS(nil)
	if err := goose.DownToContext(ctx, sqlDB, "migrations", 90); err != nil {
		t.Fatal(err)
	}
	var floor int64
	if err := pool.QueryRow(ctx, `SELECT min_migration FROM schema_floor`).Scan(&floor); err != nil || floor != 70 {
		t.Fatalf("schema_floor after 00091's Down = %d, %v; want 70", floor, err)
	}
	botRoleFixture(t, pool, []botRoleAccount{
		{name: "bea", role: "admin", kind: "person"},
		{name: "ada", role: "admin", kind: "person", owner: true},
		{name: "mia", role: "member", kind: "person"},
		{name: "uptime", role: "member", kind: "bot"},
		{name: "retired", role: "member", kind: "bot", deactivated: true},
	}, map[string][]string{
		"porch":  {"mia:owner", "uptime:admin", "retired:member", "bea:admin"},
		"cellar": {"uptime:owner", "mia:member", "retired:admin"},
		"attic":  {"uptime:owner", "ada:admin", "bea:admin"},
		"shed":   {"retired:owner", "ada:member"},
	})
	// A report item a bot held as an admin, and one a person holds.
	if _, err := pool.Exec(ctx, `
		WITH channel AS (
			INSERT INTO channels (id, space_id, name, position)
			SELECT gen_random_uuid(), id, 'general', 0 FROM spaces WHERE name = 'porch'
			RETURNING id, space_id),
		report AS (
			INSERT INTO message_reports (id, space_id, channel_id, message_sent_at, snapshot_text, snapshot_files, status)
			SELECT gen_random_uuid(), space_id, id, now(), 'spam', '{}', 1 FROM channel
			RETURNING id, space_id)
		INSERT INTO activity_items (id, user_id, kind, space_id, actor_id, report_id)
		SELECT gen_random_uuid(), u.id, 'report', report.space_id, u.id, report.id
		FROM report, users u WHERE u.username IN ('uptime', 'bea')`); err != nil {
		t.Fatal(err)
	}

	// To 00091 itself: later migrations raise the floor again and ask more
	// of a bot's row.
	if err := goose.UpToContext(ctx, sqlDB, "migrations", 91); err != nil {
		t.Fatal(err)
	}
	for space, want := range map[string][2]string{
		"porch":  {"bea:admin mia:owner retired:bot uptime:bot", "mia"},
		"cellar": {"ada:owner mia:member retired:bot uptime:bot", "ada"},
		"attic":  {"ada:owner bea:admin uptime:bot", "ada"},
		"shed":   {"ada:owner retired:bot", "ada"},
	} {
		if members, owner := spaceRoles(t, pool, space); members != want[0] || owner != want[1] {
			t.Errorf("%s: members %q owned by %s, want %q owned by %s", space, members, owner, want[0], want[1])
		}
	}
	var mismatched int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM space_members m JOIN users u ON u.id = m.user_id WHERE m.user_kind <> u.kind`).Scan(&mismatched); err != nil || mismatched != 0 {
		t.Errorf("rows whose user_kind is not the account's = %d, %v", mismatched, err)
	}
	var holders string
	if err := pool.QueryRow(ctx,
		`SELECT COALESCE(string_agg(u.username, ' ' ORDER BY u.username), '') FROM activity_items a JOIN users u ON u.id = a.user_id
		 WHERE a.report_id IS NOT NULL`).Scan(&holders); err != nil || holders != "bea" {
		t.Errorf("report items are held by %q, %v; want bea alone", holders, err)
	}
	if err := pool.QueryRow(ctx, `SELECT min_migration FROM schema_floor`).Scan(&floor); err != nil || floor != 91 {
		t.Errorf("schema_floor = %d, %v; want 91", floor, err)
	}

	// Whatever writes the row, the Bot role is a bot's and only a bot's.
	for _, bad := range []string{
		`UPDATE space_members m SET role = 'admin' FROM users u WHERE u.id = m.user_id AND u.username = 'uptime'`,
		`UPDATE space_members m SET role = 'owner' FROM users u WHERE u.id = m.user_id AND u.username = 'retired'`,
		`UPDATE space_members m SET role = 'bot' FROM users u WHERE u.id = m.user_id AND u.username = 'mia'`,
		`UPDATE space_members m SET role = 'bot', user_kind = 'bot' FROM users u WHERE u.id = m.user_id AND u.username = 'mia'`,
		`UPDATE space_members m SET role = 'member', user_kind = 'person' FROM users u WHERE u.id = m.user_id AND u.username = 'uptime'`,
		`INSERT INTO space_members (space_id, user_id, role, user_kind)
		 SELECT s.id, u.id, 'member', 'person' FROM spaces s, users u WHERE s.name = 'shed' AND u.username = 'uptime'`,
		`INSERT INTO space_members (space_id, user_id, role, user_kind)
		 SELECT s.id, u.id, 'bot', 'bot' FROM spaces s, users u WHERE s.name = 'shed' AND u.username = 'mia'`,
		`INSERT INTO space_members (space_id, user_id, role)
		 SELECT s.id, u.id, 'member' FROM spaces s, users u WHERE s.name = 'shed' AND u.username = 'mia'`,
	} {
		if tag, err := pool.Exec(ctx, bad); err == nil {
			t.Errorf("%s was allowed (%d rows)", bad, tag.RowsAffected())
		}
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO space_members (space_id, user_id, role, user_kind)
		 SELECT s.id, u.id, 'bot', 'bot' FROM spaces s, users u WHERE s.name = 'shed' AND u.username = 'uptime'`); err != nil {
		t.Errorf("a bot could not be added with the Bot role: %v", err)
	}

	// Down: a bot is a member again, and the column and its rules go.
	if err := goose.DownToContext(ctx, sqlDB, "migrations", 90); err != nil {
		t.Fatal(err)
	}
	if members, owner := spaceRoles(t, pool, "cellar"); members != "ada:owner mia:member retired:member uptime:member" || owner != "ada" {
		t.Errorf("cellar after the Down: members %q owned by %s", members, owner)
	}
	if _, err := pool.Exec(ctx, `UPDATE space_members m SET role = 'admin' FROM users u WHERE u.id = m.user_id AND u.username = 'uptime'`); err != nil {
		t.Errorf("after the Down a bot could not be made an admin: %v", err)
	}
	if err := goose.UpContext(ctx, sqlDB, "migrations"); err != nil {
		t.Fatalf("00091 a second time: %v", err)
	}
}

// With no server owner, a bot's space goes to the longest-standing
// active server admin; with nobody to take it, the migration stops.
func TestBotRoleMigrationWithoutAServerOwner(t *testing.T) {
	migrate := func(t *testing.T, accounts []botRoleAccount) (*pgxpool.Pool, error) {
		t.Helper()
		pool := dbtest.New(t)
		ctx := context.Background()
		sqlDB := stdlib.OpenDBFromPool(pool)
		t.Cleanup(func() { _ = sqlDB.Close() })
		if err := goose.DownToContext(ctx, sqlDB, "migrations", 90); err != nil {
			t.Fatal(err)
		}
		botRoleFixture(t, pool, accounts, map[string][]string{"cellar": {"uptime:owner", "mia:member"}})
		return pool, goose.UpContext(ctx, sqlDB, "migrations")
	}
	goose.SetBaseFS(os.DirFS("."))
	defer goose.SetBaseFS(nil)

	t.Run("the longest-standing active admin", func(t *testing.T) {
		pool, err := migrate(t, []botRoleAccount{
			{name: "gone", role: "admin", kind: "person", deactivated: true},
			{name: "mia", role: "member", kind: "person"},
			{name: "ada", role: "admin", kind: "person"},
			{name: "bea", role: "admin", kind: "person"},
			{name: "uptime", role: "member", kind: "bot"},
		})
		if err != nil {
			t.Fatal(err)
		}
		if members, owner := spaceRoles(t, pool, "cellar"); members != "ada:owner mia:member uptime:bot" || owner != "ada" {
			t.Errorf("cellar: members %q owned by %s", members, owner)
		}
	})
	t.Run("nobody to take it", func(t *testing.T) {
		pool, err := migrate(t, []botRoleAccount{
			{name: "gone", role: "admin", kind: "person", deactivated: true},
			{name: "mia", role: "member", kind: "person"},
			{name: "uptime", role: "member", kind: "bot"},
		})
		if err == nil || !strings.Contains(err.Error(), "a bot owns a space") {
			t.Fatalf("migration with no admin: %v, want it to stop", err)
		}
		// Nothing of the migration stays behind.
		if members, owner := spaceRoles(t, pool, "cellar"); members != "mia:member uptime:owner" || owner != "uptime" {
			t.Errorf("cellar after the refused migration: members %q owned by %s", members, owner)
		}
	})
	t.Run("no bot owns a space", func(t *testing.T) {
		pool := dbtest.New(t)
		ctx := context.Background()
		sqlDB := stdlib.OpenDBFromPool(pool)
		t.Cleanup(func() { _ = sqlDB.Close() })
		if err := goose.DownToContext(ctx, sqlDB, "migrations", 90); err != nil {
			t.Fatal(err)
		}
		botRoleFixture(t, pool, []botRoleAccount{
			{name: "mia", role: "member", kind: "person"},
			{name: "uptime", role: "member", kind: "bot"},
		}, map[string][]string{"porch": {"mia:owner", "uptime:admin"}})
		if err := goose.UpToContext(ctx, sqlDB, "migrations", 91); err != nil {
			t.Fatalf("a server with no admin and no bot-owned space: %v", err)
		}
		if members, owner := spaceRoles(t, pool, "porch"); members != "mia:owner uptime:bot" || owner != "mia" {
			t.Errorf("porch: members %q owned by %s", members, owner)
		}
	})
}
