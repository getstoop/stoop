package db_test

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The space_creation_space_admins migration moves a server that let
// everyone create spaces to server and space admins, leaves server admins
// only as it was, and its down step puts everyone back.
func TestSpaceCreationSpaceAdminsMigration(t *testing.T) {
	version := migrationVersion(t, "space_creation_space_admins")
	pool := dbtest.New(t)
	ctx := context.Background()
	sqlDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = sqlDB.Close() }()
	goose.SetBaseFS(os.DirFS("."))
	defer goose.SetBaseFS(nil)
	if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
		t.Fatal(err)
	}
	set := func(value string) {
		t.Helper()
		if _, err := pool.Exec(ctx, `INSERT INTO instance_settings (key, value) VALUES ('space_creation', $1)
			ON CONFLICT (key) DO UPDATE SET value = excluded.value`, value); err != nil {
			t.Fatal(err)
		}
	}
	stored := func() string {
		t.Helper()
		var value string
		if err := pool.QueryRow(ctx, `SELECT value::text FROM instance_settings WHERE key = 'space_creation'`).Scan(&value); err != nil {
			t.Fatal(err)
		}
		return value
	}
	up := func() {
		t.Helper()
		if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
			t.Fatal(err)
		}
	}
	down := func() {
		t.Helper()
		if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
			t.Fatal(err)
		}
	}

	set(`"everyone"`)
	up()
	if got := stored(); got != `"space_admins"` {
		t.Errorf("everyone became %s, want \"space_admins\"", got)
	}
	down()
	if got := stored(); got != `"everyone"` {
		t.Errorf("down left %s, want \"everyone\"", got)
	}

	set(`"admins"`)
	up()
	if got := stored(); got != `"admins"` {
		t.Errorf("admins became %s", got)
	}
}
