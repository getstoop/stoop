package db_test

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// 00087 lets an activity item point at a case about a person, and only
// in a person report's shape: no space, channel, message or message
// report, and keeps a message report's item to its own shape. Its Down
// deletes the person report items and leaves every other row.
func TestUserReportActivityMigration(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	sqlDB := stdlib.OpenDBFromPool(pool)
	defer func() { _ = sqlDB.Close() }()
	goose.SetBaseFS(os.DirFS("."))
	defer goose.SetBaseFS(nil)

	var admin, subject, space, channel string
	if err := pool.QueryRow(ctx, `INSERT INTO users (id, username, role) VALUES (gen_random_uuid(), 'root', 'admin') RETURNING id`).Scan(&admin); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO users (id, username) VALUES (gen_random_uuid(), 'bea') RETURNING id`).Scan(&subject); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO spaces (id, name, owner_id) VALUES (gen_random_uuid(), 'Porch', $1) RETURNING id`, admin).Scan(&space); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx,
		`INSERT INTO channels (id, space_id, name, kind, dm_key) VALUES (gen_random_uuid(), NULL, '', 3, 'pair') RETURNING id`).Scan(&channel); err != nil {
		t.Fatal(err)
	}
	const report, messageReport = "00000000-0000-7000-8000-000000000001", "00000000-0000-7000-8000-000000000002"
	if _, err := pool.Exec(ctx, `INSERT INTO user_reports (id, subject_id, status) VALUES ($1, $2, 1)`, report, subject); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO message_reports (id, space_id, channel_id, message_sent_at, snapshot_text, snapshot_files, status)
		 VALUES ($1, $2, $3, now(), 'buy my coins', '{}', 1)`, messageReport, space, channel); err != nil {
		t.Fatal(err)
	}
	insert := func(kind string, spaceID, channelID, userReportID any) error {
		_, err := pool.Exec(ctx,
			`INSERT INTO activity_items (id, user_id, kind, space_id, channel_id, user_report_id, actor_id)
			 VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $1)`, admin, kind, spaceID, channelID, userReportID)
		return err
	}
	if err := insert("user_report", nil, nil, report); err != nil {
		t.Fatalf("a person report item: %v", err)
	}
	if err := insert("user_report", nil, nil, report); err == nil {
		t.Error("a second item for the same case and admin was stored")
	}
	if err := insert("user_report", space, nil, report); err == nil {
		t.Error("a person report item with a space was stored")
	}
	if err := insert("user_report", nil, nil, nil); err == nil {
		t.Error("a person report item with no case was stored")
	}
	if err := insert("dm", nil, channel, report); err == nil {
		t.Error("a direct message item pointing at a case was stored")
	}
	if err := insert("user_report", nil, channel, report); err == nil {
		t.Error("a person report item with a channel was stored")
	}
	if err := insert("dm", nil, channel, nil); err != nil {
		t.Fatalf("a direct message item: %v", err)
	}
	insertReport := func(userReportID any) error {
		_, err := pool.Exec(ctx,
			`INSERT INTO activity_items (id, user_id, kind, space_id, report_id, user_report_id, actor_id)
			 VALUES (gen_random_uuid(), $1, 'report', $2, $3, $4, $1)`, admin, space, messageReport, userReportID)
		return err
	}
	if err := insertReport(report); err == nil {
		t.Error("a message report item pointing at a case about a person was stored")
	}
	if err := insertReport(nil); err != nil {
		t.Fatalf("a message report item after 00087: %v", err)
	}

	if err := goose.DownToContext(ctx, sqlDB, "migrations", 86); err != nil {
		t.Fatal(err)
	}
	var columns, personItems, others int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM information_schema.columns WHERE table_name = 'activity_items' AND column_name = 'user_report_id'`).Scan(&columns); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE kind = 'user_report'), count(*) FILTER (WHERE kind <> 'user_report') FROM activity_items`).Scan(&personItems, &others); err != nil {
		t.Fatal(err)
	}
	if columns != 0 || personItems != 0 || others != 2 {
		t.Errorf("after 00087's Down: %d user_report_id columns, %d person report items, %d others; want 0, 0 and 2", columns, personItems, others)
	}

	if err := goose.UpContext(ctx, sqlDB, "migrations"); err != nil {
		t.Fatal(err)
	}
	if err := insert("user_report", nil, nil, report); err != nil {
		t.Fatalf("after going up again, a person report item: %v", err)
	}
	// The item goes with its case.
	if _, err := pool.Exec(ctx, `DELETE FROM user_reports WHERE id = $1`, report); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM activity_items WHERE kind = 'user_report'`).Scan(&personItems); err != nil {
		t.Fatal(err)
	}
	if personItems != 0 {
		t.Errorf("%d person report items outlived their case", personItems)
	}
}
