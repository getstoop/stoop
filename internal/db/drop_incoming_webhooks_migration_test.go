package db_test

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The drop_incoming_webhooks migration drops the hooks' table, their
// credentials with their channel bounds, and their setting; a bot token,
// its space bound, the bot itself and the other settings stay. A bot a
// hook put in a private channel leaves it, with its activity there; a
// bot added by hand or one that made the channel stays, as do people.
// The hook sweep's schedule and runs take the integrations sweep's kind.
func TestDropIncomingWebhooksMigration(t *testing.T) {
	version := migrationVersion(t, "drop_incoming_webhooks")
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
	casey := row(`INSERT INTO users (id, username, role) VALUES (gen_random_uuid(), 'casey', 'admin') RETURNING id`)
	bot := row(`INSERT INTO users (id, username, role, kind, created_by) VALUES (gen_random_uuid(), 'uptime', 'member', 'bot', $1) RETURNING id`, casey)
	space := row(`INSERT INTO spaces (id, name, owner_id) VALUES (gen_random_uuid(), 'Porch', $1) RETURNING id`, casey)
	channel := row(`INSERT INTO channels (id, space_id, name) VALUES (gen_random_uuid(), $1, 'general') RETURNING id`, space)
	joined := row(`INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, 'bot', 'bot') RETURNING joined_at::text`, space, bot)

	token := row(`INSERT INTO credentials (id, holder_id, kind, token_hash, grants)
		VALUES (gen_random_uuid(), $1, 'bot_token', 'token', '{messages.post}') RETURNING id`, bot)
	exec(`INSERT INTO credential_bounds (credential_id, space_id, member_id, member_since) VALUES ($1, $2, $3, $4::timestamptz)`, token, space, bot, joined)
	hook := row(`INSERT INTO credentials (id, holder_id, kind, token_hash, grants)
		VALUES (gen_random_uuid(), $1, 'incoming_hook', 'hook', '{messages.post}') RETURNING id`, bot)
	exec(`INSERT INTO credential_bounds (credential_id, channel_id) VALUES ($1, $2)`, hook, channel)
	exec(`INSERT INTO incoming_webhooks (id, space_id, channel_id, bot_user_id, credential_id, name, created_by)
		VALUES (gen_random_uuid(), $1, $2, $3, $4, 'alerts', $5)`, space, channel, bot, hook, casey)
	exec(`INSERT INTO instance_settings (key, value) VALUES ('webhooks_incoming', 'false'), ('webhooks_outgoing', 'false')`)

	// Private channels: secret, where casey's hook put the bot; ops, where
	// casey added it by hand; notes, which the bot made and casey then
	// pointed a hook into.
	exec(`INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, 'owner', 'person')`, space, casey)
	private := func(name string) string {
		return row(`INSERT INTO channels (id, space_id, name, private) VALUES (gen_random_uuid(), $1, $2, true) RETURNING id`, space, name)
	}
	secret, ops, notes, both := private("secret"), private("ops"), private("notes"), private("both")
	member := func(channelID, userID, addedBy string) {
		exec(`INSERT INTO channel_members (channel_id, space_id, user_id, added_by) VALUES ($1, $2, $3, $4)`, channelID, space, userID, addedBy)
	}
	member(secret, casey, casey)
	member(secret, bot, casey)
	member(ops, bot, casey)
	member(notes, bot, bot)
	// both: casey added the bot by name and also pointed a hook in. The two
	// paths wrote the same row, so the migration takes it for the hook's
	// and the bot goes. That is the accepted cost, not the ideal.
	member(both, bot, casey)
	for _, channelID := range []string{secret, notes, both} {
		exec(`INSERT INTO incoming_webhooks (id, space_id, channel_id, bot_user_id, name, created_by)
			VALUES (gen_random_uuid(), $1, $2, $3, 'alerts', $4)`, space, channelID, bot, casey)
	}
	activity := func(channelID string) string {
		return row(`INSERT INTO activity_items (id, user_id, kind, space_id, channel_id, actor_id)
			VALUES (gen_random_uuid(), $1, 'mention', $2, $3, $4) RETURNING id`, bot, space, channelID, casey)
	}
	secretActivity, opsActivity, notesActivity := activity(secret), activity(ops), activity(notes)

	exec(`INSERT INTO job_schedules (kind, interval_ms, enabled, next_due) VALUES ('sweep_hooks', 60000, true, now())`)
	exec(`INSERT INTO jobs (id, kind, state, max_attempts, not_before, created_at)
		VALUES (gen_random_uuid(), 'sweep_hooks', 'succeeded', 1, now(), now()), (gen_random_uuid(), 'sweep_hooks', 'queued', 1, now(), now())`)

	if err := goose.UpToContext(ctx, sqlDB, "migrations", version); err != nil {
		t.Fatal(err)
	}
	count := func(query string, args ...any) int {
		t.Helper()
		var rows int
		if err := pool.QueryRow(ctx, query, args...).Scan(&rows); err != nil {
			t.Fatal(err)
		}
		return rows
	}
	if got := count(`SELECT count(*) FROM credentials WHERE id = $1`, hook); got != 0 {
		t.Error("the hook's credential is still there")
	}
	if got := count(`SELECT count(*) FROM credential_bounds WHERE credential_id = $1 AND space_id = $2`, token, space); got != 1 {
		t.Error("the bot token lost its space bound")
	}
	if got := count(`SELECT count(*) FROM users WHERE id = $1 AND deactivated_at IS NULL`, bot); got != 1 {
		t.Error("the bot was deactivated")
	}
	if got := count(`SELECT count(*) FROM information_schema.tables WHERE table_name = 'incoming_webhooks'`); got != 0 {
		t.Error("incoming_webhooks is still there")
	}
	if got := count(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'credential_bounds' AND column_name = 'channel_id'`); got != 0 {
		t.Error("credential_bounds.channel_id is still there")
	}
	if got := count(`SELECT count(*) FROM instance_settings WHERE key = 'webhooks_incoming'`); got != 0 {
		t.Error("the incoming switch is still saved")
	}
	if got := count(`SELECT count(*) FROM instance_settings WHERE key = 'webhooks_outgoing'`); got != 1 {
		t.Error("the outgoing switch went with it")
	}
	inChannel := func(channelID, userID string) bool {
		t.Helper()
		return count(`SELECT count(*) FROM channel_members WHERE channel_id = $1 AND user_id = $2`, channelID, userID) == 1
	}
	if inChannel(secret, bot) {
		t.Error("the bot a hook put in a private channel is still in it")
	}
	if !inChannel(secret, casey) {
		t.Error("a person left the private channel with the bot")
	}
	if !inChannel(ops, bot) || !inChannel(notes, bot) {
		t.Error("a bot added by hand, or one that made the channel, left it")
	}
	if got := count(`SELECT count(*) FROM space_members WHERE space_id = $1 AND user_id = $2`, space, bot); got != 1 {
		t.Error("the bot left the space")
	}
	if got := count(`SELECT count(*) FROM activity_items WHERE id = $1`, secretActivity); got != 0 {
		t.Error("the bot's activity in the channel it left is still there")
	}
	if got := count(`SELECT count(*) FROM activity_items WHERE id = $1`, opsActivity); got != 1 {
		t.Error("the bot's activity in a channel it stays in went")
	}
	if got := count(`SELECT count(*) FROM activity_items WHERE id = $1`, notesActivity); got != 1 {
		t.Error("the bot's activity in a channel it made, which has a hook, went")
	}
	if inChannel(both, bot) {
		t.Error("a bot added by name by the hook's creator stayed (accepted: the rows can't be told apart)")
	}
	if got := count(`SELECT count(*) FROM job_schedules WHERE kind = 'sweep_hooks'`) + count(`SELECT count(*) FROM jobs WHERE kind = 'sweep_hooks'`); got != 0 {
		t.Errorf("%d schedule or job rows still name sweep_hooks", got)
	}
	if got := count(`SELECT count(*) FROM job_schedules WHERE kind = 'sweep_integrations'`); got != 1 {
		t.Errorf("%d sweep_integrations schedules, want 1", got)
	}
	if got := count(`SELECT count(*) FROM jobs WHERE kind = 'sweep_integrations'`); got != 2 {
		t.Errorf("%d sweep_integrations jobs, want the 2 there were", got)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO credentials (id, holder_id, kind, token_hash, grants)
		VALUES (gen_random_uuid(), $1, 'incoming_hook', 'again', '{messages.post}')`, bot); err == nil {
		t.Error("a hook credential can still be written")
	}
	if err := goose.DownToContext(ctx, sqlDB, "migrations", version-1); err != nil {
		t.Fatalf("down: %v", err)
	}
}
