package db_test

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The users_last_active migration starts each person from the latest use
// of the sessions they hold, or a session's creation when its use was
// never recorded; a personal token's use doesn't count, and someone with
// no session stays null.
func TestUsersLastActiveMigration(t *testing.T) {
	version := migrationVersion(t, "users_last_active")
	pool := dbtest.New(t)
	ctx := context.Background()
	sqlDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = sqlDB.Close() }()
	goose.SetBaseFS(os.DirFS("."))
	defer goose.SetBaseFS(nil)
	if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
		t.Fatal(err)
	}
	person := func(name string) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `INSERT INTO users (id, username) VALUES (gen_random_uuid(), $1) RETURNING id`, name).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	base := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	credential := func(holder, kind string, createdAt time.Time, lastUsedAt *time.Time) {
		t.Helper()
		var grants []string
		if kind != "session" {
			grants = []string{"messages.read"}
		}
		if _, err := pool.Exec(ctx, `INSERT INTO credentials (id, holder_id, kind, token_hash, grants, created_at, last_used_at)
			VALUES (gen_random_uuid(), $1, $2, gen_random_uuid()::text::bytea, $3, $4, $5)`,
			holder, kind, grants, createdAt, lastUsedAt); err != nil {
			t.Fatal(err)
		}
	}
	used, later := base.Add(2*time.Hour), base.Add(5*time.Hour)

	ada := person("ada") // a used session, and a newer one never used
	credential(ada, "session", base, &used)
	credential(ada, "session", base.Add(time.Hour), nil)
	credential(ada, "personal_token", base, &later)
	bea := person("bea") // a session never used
	credential(bea, "session", base, nil)
	cyd := person("cyd") // only a personal token
	credential(cyd, "personal_token", base, &later)

	if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
		t.Fatal(err)
	}
	for _, want := range []struct {
		id   string
		name string
		at   *time.Time
	}{{ada, "ada", &used}, {bea, "bea", &base}, {cyd, "cyd", nil}} {
		var got *time.Time
		if err := pool.QueryRow(ctx, `SELECT last_active_at FROM users WHERE id = $1`, want.id).Scan(&got); err != nil {
			t.Fatal(err)
		}
		switch {
		case want.at == nil && got != nil:
			t.Errorf("%s: last_active_at = %v, want null", want.name, got)
		case want.at != nil && (got == nil || !got.Equal(*want.at)):
			t.Errorf("%s: last_active_at = %v, want %v", want.name, got, want.at)
		}
	}
}
