package chat

import (
	"context"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// A bot's rows in an announcement channel are judged on what holds under
// the channel's lock, not on what an earlier read saw
// (docs/architecture/permissions.md → Actions asked of bots alone).

// botInSpace adds a bot, made by ada, to the fixture's space and returns
// its id and a context for it holding a bot token with grants.
func (f *systemRows) botInSpace(name string, grants ...authctx.Action) (string, context.Context) {
	f.t.Helper()
	botID := uuid.NewString()
	if _, err := f.pool.Exec(context.Background(),
		`INSERT INTO users (id, username, password_hash, role, kind, created_by) VALUES ($1, $2, '', 'member', 'bot', $3)`,
		botID, name, authctx.UserID(f.ada)); err != nil {
		f.t.Fatal(err)
	}
	if err := f.svc.AddBotMember(context.Background(), f.spaceID, botID); err != nil {
		f.t.Fatal(err)
	}
	return botID, authctx.WithIdentity(context.Background(), authctx.Identity{
		UserID: botID, Role: authctx.RoleMember, Kind: authctx.KindBot,
		Credential: authctx.Credential{
			ID: uuid.NewString(), Kind: authctx.CredentialBotToken, Grants: grants,
			Bounded: true, Spaces: []string{f.spaceID},
		},
	})
}

// lockChannelFor takes the channel's row in a transaction of its own and
// returns the queries on it and the commit that lets others through.
func (f *systemRows) lockChannelFor(channelID string) (*dbgen.Queries, func()) {
	f.t.Helper()
	ctx := context.Background()
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { _ = tx.Rollback(ctx) })
	held := f.svc.q.WithTx(tx)
	if _, err := held.LockChannel(ctx, channelID); err != nil {
		f.t.Fatal(err)
	}
	return held, func() {
		if err := tx.Commit(ctx); err != nil {
			f.t.Fatal(err)
		}
	}
}

// A bot without the grant sends an announcement channel's current topic,
// which changes nothing as it reads it. Another edit lands before the
// bot's change takes the lock: the bot's would now record a row, and is
// refused.
func TestBotChannelChangeIsJudgedUnderTheLock(t *testing.T) {
	fixture := newSystemRows(t)
	admins := chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_ADMINS
	if err := fixture.update(fixture.ada, &chatv1.UpdateChannelRequest{PostPolicy: &admins, Topic: new("Bins on Thursday")}); err != nil {
		t.Fatal(err)
	}
	_, bot := fixture.botInSpace("caretaker", authctx.ChannelsManage, authctx.MessagesPost)

	// Alone, the same topic records nothing and needs nothing.
	if err := fixture.update(bot, &chatv1.UpdateChannelRequest{Topic: new("Bins on Thursday")}); err != nil {
		t.Fatalf("a change that changes nothing: %v", err)
	}

	held, release := fixture.lockChannelFor(fixture.channel.ID)
	done := make(chan error, 1)
	go func() {
		done <- fixture.update(bot, &chatv1.UpdateChannelRequest{Topic: new("Bins on Thursday")})
	}()
	time.Sleep(settleFor)
	if _, err := held.UpdateChannel(context.Background(), dbgen.UpdateChannelParams{
		ID: fixture.channel.ID, Topic: new("Bins on Friday"),
	}); err != nil {
		t.Fatal(err)
	}
	release()
	if err := <-done; connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("the bot's change after the other landed: %v, want permission_denied", err)
	}
	if topic := fixture.channelRow(fixture.channel.ID).Topic; topic != "Bins on Friday" {
		t.Errorf("the topic is %q, want the other edit's", topic)
	}
}

// tableTokens reads bot tokens with auth's own queries, standing in for
// auth behind the BotTokens port.
type tableTokens struct{ pool *pgxpool.Pool }

func (tableTokens) DeleteDeadTokens(context.Context, string) error { return nil }

func (tokens tableTokens) BotToken(ctx context.Context, id string) (authctx.Credential, string, bool, error) {
	tx, err := tokens.pool.Begin(ctx)
	if err != nil {
		return authctx.Credential{}, "", false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	return tokens.RunningBotTokenIn(ctx, tx, id)
}

func (tableTokens) RunningBotTokenIn(ctx context.Context, tx pgx.Tx, id string) (authctx.Credential, string, bool, error) {
	row, err := dbgen.New(tx).GetRunningBotToken(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return authctx.Credential{}, "", false, nil
	}
	if err != nil {
		return authctx.Credential{}, "", false, err
	}
	grants := make([]authctx.Action, len(row.Grants))
	for index, grant := range row.Grants {
		grants[index] = authctx.Action(grant)
	}
	return authctx.Credential{
		ID: row.ID, Kind: authctx.CredentialBotToken, Grants: grants, Bounded: true, Spaces: row.BoundSpaces,
	}, row.HolderID, true, nil
}

// botTokenFor mints a bot token carrying messages.post, bound to the
// bot's membership of the fixture's space.
func (f *systemRows) botTokenFor(botID string) string {
	f.t.Helper()
	ctx := context.Background()
	var tokenID string
	if err := f.pool.QueryRow(ctx, `INSERT INTO credentials (id, holder_id, kind, token_hash, grants, bounded)
		VALUES (gen_random_uuid(), $1, 'bot_token', $2, '{messages.post}', true) RETURNING id`,
		botID, []byte(uuid.NewString())).Scan(&tokenID); err != nil {
		f.t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `INSERT INTO credential_bounds (credential_id, space_id, member_id, member_since)
		SELECT $1, space_id, user_id, joined_at FROM space_members WHERE space_id = $2 AND user_id = $3`,
		tokenID, f.spaceID, botID); err != nil {
		f.t.Fatal(err)
	}
	return tokenID
}

// eventByBot is an event whose card ada made, recorded as the bot's with
// a token of the bot's, and the row the start job would have listed.
func (f *systemRows) eventByBot(botID string) (dbgen.ListDueEventStartsRow, time.Time) {
	f.t.Helper()
	card := f.event(f.ada, &chatv1.CreateEventRequest{})
	tokenID := f.botTokenFor(botID)
	if _, err := f.pool.Exec(context.Background(), `UPDATE scheduled_events SET credential_id = $1 WHERE message_id = $2`, tokenID, card.Id); err != nil {
		f.t.Fatal(err)
	}
	due := dbgen.ListDueEventStartsRow{
		MessageID: card.Id, ChannelID: f.channel.ID, CredentialID: &tokenID,
		AuthorID: botID, AuthorKind: string(authctx.KindBot),
	}
	return due, startOf(card).Add(30 * time.Minute)
}

// whileHeld runs deliver while another transaction holds the channel's
// row, runs change in that transaction once deliver is waiting on it, and
// commits it.
func (f *systemRows) whileHeld(deliver func() error, change heldChange) error {
	f.t.Helper()
	ctx := context.Background()
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		f.t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := f.svc.q.WithTx(tx).LockChannel(ctx, f.channel.ID); err != nil {
		f.t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- deliver() }()
	time.Sleep(settleFor)
	if _, err := tx.Exec(ctx, change.statement, change.arg); err != nil {
		f.t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		f.t.Fatal(err)
	}
	return <-done
}

// heldChange is a change committed while a delivery waits, and its undo.
type heldChange struct {
	name, statement, undo string
	arg                   string
}

// changesWhileWaiting are the cases: the channel made an announcement
// channel, and the bot's creator deactivated.
func (f *systemRows) changesWhileWaiting(botID string) []heldChange {
	return []heldChange{
		{"a policy changed", `UPDATE channels SET post_policy = 'admins' WHERE id = $1`,
			`UPDATE channels SET post_policy = 'everyone' WHERE id = $1`, f.channel.ID},
		{"its creator deactivated", `UPDATE users SET deactivated_at = now() WHERE id = (SELECT created_by FROM users WHERE id = $1)`,
			`UPDATE users SET deactivated_at = NULL WHERE id = (SELECT created_by FROM users WHERE id = $1)`, botID},
	}
}

func (f *systemRows) undo(change heldChange) {
	f.t.Helper()
	if _, err := f.pool.Exec(context.Background(), change.undo, change.arg); err != nil {
		f.t.Fatal(err)
	}
}

// alertCount is how many activity items exist.
func (f *systemRows) alertCount() int {
	f.t.Helper()
	var count int
	if err := f.pool.QueryRow(context.Background(), `SELECT count(*) FROM activity_items`).Scan(&count); err != nil {
		f.t.Fatal(err)
	}
	return count
}

// A bot's start line is decided again under the channel's lock, on
// everything as it reads then: a policy changed or a creator
// deactivated while the run waited is a final refusal (claimed, no
// line, nobody told), and a stale listing is judged by the token the
// event records now.
func TestBotEventStartIsDecidedUnderTheLock(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.svc.UseBotTokens(tableTokens{fixture.pool})
	ctx := context.Background()
	botID, _ := fixture.botInSpace("caretaker")
	deliver := func(due dbgen.ListDueEventStartsRow, at time.Time, want eventStartOutcome) {
		t.Helper()
		outcome, err := fixture.svc.deliverEventStart(ctx, due, at)
		if err != nil || outcome != want {
			t.Fatalf("%s: %v, %v, want %v", due.MessageID, outcome, err, want)
		}
	}

	// Listed with a token since replaced: the one recorded now decides.
	due, at := fixture.eventByBot(botID)
	listed := due
	listed.CredentialID = nil
	deliver(listed, at, eventStartDelivered)

	for _, change := range fixture.changesWhileWaiting(botID) {
		due, at := fixture.eventByBot(botID)
		before := fixture.alertCount()
		lines := len(fixture.startLines(fixture.channel.ID))
		var outcome eventStartOutcome
		err := fixture.whileHeld(func() error {
			var err error
			outcome, err = fixture.svc.deliverEventStart(ctx, due, at)
			return err
		}, change)
		if err != nil || outcome != eventStartSkipped {
			t.Errorf("%s while the run waited: %v, %v, want skipped", change.name, outcome, err)
		}
		if got := len(fixture.startLines(fixture.channel.ID)); got != lines {
			t.Errorf("%s while the run waited: %d start lines, want %d", change.name, got, lines)
		}
		if fixture.alertCount() != before {
			t.Errorf("%s while the run waited: someone was told", change.name)
		}
		fixture.undo(change)
	}
}

// A bot's reminder is decided again under the channel's lock: a policy
// changed or a creator deactivated while the run waited drops it,
// unposted, and nobody is told.
func TestBotReminderIsDecidedUnderTheLock(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.svc.UseBotTokens(tableTokens{fixture.pool})
	ctx := context.Background()
	botID, _ := fixture.botInSpace("caretaker")
	for _, change := range fixture.changesWhileWaiting(botID) {
		tokenID := fixture.botTokenFor(botID)
		var reminderID string
		if err := fixture.pool.QueryRow(ctx, `INSERT INTO reminders (id, channel_id, user_id, content, remind_at, credential_id)
			VALUES (gen_random_uuid(), $1, $2, 'Bins out', now(), $3) RETURNING id`,
			fixture.channel.ID, botID, tokenID).Scan(&reminderID); err != nil {
			t.Fatal(err)
		}
		due := dbgen.ListDueRemindersRow{
			ID: reminderID, ChannelID: fixture.channel.ID, UserID: botID, Content: "Bins out", CredentialID: &tokenID,
		}
		before := fixture.alertCount()
		var outcome reminderOutcome
		err := fixture.whileHeld(func() error {
			var err error
			outcome, err = fixture.svc.deliverReminder(ctx, due, time.Now())
			return err
		}, change)
		if err != nil || outcome != reminderDropped {
			t.Errorf("%s while the run waited: %v, %v, want dropped", change.name, outcome, err)
		}
		var posted int
		if err := fixture.pool.QueryRow(ctx, `SELECT count(*) FROM messages WHERE channel_id = $1 AND kind = $2`,
			fixture.channel.ID, kindReminder).Scan(&posted); err != nil {
			t.Fatal(err)
		}
		if posted != 0 {
			t.Errorf("%s while the run waited: %d reminder rows posted, want none", change.name, posted)
		}
		if fixture.alertCount() != before {
			t.Errorf("%s while the run waited: someone was told", change.name)
		}
		fixture.undo(change)
	}
}
