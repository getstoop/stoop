// Package dbtest provides throwaway, fully migrated databases for
// integration tests. Tests skip when STOOP_TEST_DATABASE_URL is unset
// (CI sets it; locally point it at the dev Postgres on :5440).
package dbtest

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/getstoop/stoop/internal/db"
)

const envVar = "STOOP_TEST_DATABASE_URL"

// templateLockKey is the advisory lock a test process holds on the base
// database while it looks for the template and builds it if it is
// missing, so packages testing side by side build it once. The
// migrations lock is 4207012.
const templateLockKey = 4207013

// New creates a fresh, fully migrated database on the server named by
// STOOP_TEST_DATABASE_URL and drops it when the test finishes.
//
// The migrations run once, into a template database, and each test gets a
// copy of it: copying takes a small fraction of the time the migrations
// do. The template is named after a digest of the migrations and the base
// database, so a checkout with different migrations builds its own, and
// it is left in place for the next run. Old ones are never dropped,
// because another checkout may be copying one; on a long-lived Postgres
// they can be dropped by hand (they are named stoop_test_template_*).
func New(t *testing.T) *pgxpool.Pool {
	t.Helper()
	base := baseURL(t)
	template.once.Do(func() { template.name, template.err = ensureTemplate(base) })
	if template.err != nil {
		t.Fatalf("build template database: %v", template.err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool, err := db.Connect(ctx, newDatabase(t, base, template.name), 0)
	if err != nil {
		t.Fatalf("connect to test database: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// NewURL creates a fresh, unmigrated database and returns its URL, for a
// test that connects and migrates itself (the whole app, say). It is
// dropped when the test finishes; whatever connected must have closed.
func NewURL(t *testing.T) string {
	t.Helper()
	return newDatabase(t, baseURL(t), "")
}

func baseURL(t *testing.T) string {
	t.Helper()
	baseURL := os.Getenv(envVar)
	if baseURL == "" {
		t.Skipf("%s not set; skipping database test", envVar)
	}
	return baseURL
}

// newDatabase creates a database, a copy of the one named in from unless
// that is empty, and returns its URL. It is dropped when the test finishes.
func newDatabase(t *testing.T, baseURL, from string) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	admin, err := pgxpool.New(ctx, baseURL)
	if err != nil {
		t.Fatalf("connect to %s: %v", envVar, err)
	}

	var suffix [6]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		t.Fatal(err)
	}
	name := "stoop_test_" + hex.EncodeToString(suffix[:])
	create := "CREATE DATABASE " + name
	if from != "" {
		create += " TEMPLATE " + from
	}
	if _, err := admin.Exec(ctx, create); err != nil {
		admin.Close()
		t.Fatalf("create test database: %v", err)
	}

	testURL, err := withDatabase(baseURL, name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if _, err := admin.Exec(ctx, "DROP DATABASE "+name); err != nil {
			t.Logf("drop test database %s: %v", name, err)
		}
		admin.Close()
	})
	return testURL
}

func withDatabase(baseURL, name string) (string, error) {
	parsed, err := url.Parse(baseURL)
	if err != nil {
		return "", err
	}
	parsed.Path = "/" + name
	return parsed.String(), nil
}

// template is this process's migrated template database, found or built
// by the first test that asks for one.
var template struct {
	once sync.Once
	name string
	err  error
}

// ensureTemplate returns the name of the template database for this
// binary's migrations, building it first if no process has yet.
func ensureTemplate(baseURL string) (string, error) {
	// Long enough to wait out another process building it on a slow runner.
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	digest, err := db.MigrationsDigest()
	if err != nil {
		return "", err
	}
	// Parsed as a pool's URL, which may carry pool settings a plain
	// connection would send to the server as unknown parameters.
	parsed, err := pgxpool.ParseConfig(baseURL)
	if err != nil {
		return "", fmt.Errorf("parse %s: %w", envVar, err)
	}
	// The lock lives in the base database while the template's name is
	// known to the whole server, so the name carries the base database:
	// everyone who could build this template then waits on the same lock.
	scope := sha256.Sum256([]byte(digest + ":" + parsed.ConnConfig.Database))
	name := "stoop_test_template_" + hex.EncodeToString(scope[:8])

	// One connection, because the advisory lock belongs to its session;
	// closing it lets the lock go.
	admin, err := pgx.ConnectConfig(ctx, parsed.ConnConfig)
	if err != nil {
		return "", fmt.Errorf("connect to %s: %w", envVar, err)
	}
	defer func() { _ = admin.Close(context.Background()) }()
	if _, err := admin.Exec(ctx, "SELECT pg_advisory_lock($1)", templateLockKey); err != nil {
		return "", fmt.Errorf("lock for the template: %w", err)
	}

	var exists bool
	if err := admin.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)", name).Scan(&exists); err != nil {
		return "", err
	}
	if exists {
		return name, nil
	}

	// Built under another name and renamed when whole, so a run that dies
	// part way never leaves a half-migrated template behind its real name.
	building := name + "_building"
	if _, err := admin.Exec(ctx, "DROP DATABASE IF EXISTS "+building); err != nil {
		return "", err
	}
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+building); err != nil {
		return "", err
	}
	buildingURL, err := withDatabase(baseURL, building)
	if err != nil {
		return "", err
	}
	if err := migrate(ctx, buildingURL); err != nil {
		return "", err
	}
	// Copying fails while anyone is connected to the template, so nobody
	// may connect: a psql left open on it would fail every test.
	if _, err := admin.Exec(ctx, "ALTER DATABASE "+building+" ALLOW_CONNECTIONS false"); err != nil {
		return "", err
	}
	if _, err := admin.Exec(ctx, "ALTER DATABASE "+building+" RENAME TO "+name); err != nil {
		return "", err
	}
	return name, nil
}

func migrate(ctx context.Context, databaseURL string) error {
	pool, err := db.Connect(ctx, databaseURL, 0)
	if err != nil {
		return err
	}
	defer pool.Close()
	return db.Migrate(ctx, pool)
}

// NewUser adds a person whose password can't be used and returns their
// id, for a module test that may not import auth. role is "admin" or
// "member".
func NewUser(t *testing.T, pool *pgxpool.Pool, username, role string) string {
	t.Helper()
	id := uuid.NewString()
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO users (id, username, password_hash, role) VALUES ($1, $2, '', $3)`, id, username, role); err != nil {
		t.Fatalf("add user %s: %v", username, err)
	}
	return id
}
