package chat

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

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

// eventByBot is an event whose card ada made, recorded as the bot's with
// a token of the bot's, and the row the start job would have listed.
func (f *systemRows) eventByBot(botID string) (dbgen.ListDueEventStartsRow, time.Time) {
	f.t.Helper()
	ctx := context.Background()
	card := f.event(f.ada, &chatv1.CreateEventRequest{})
	var tokenID string
	if err := f.pool.QueryRow(ctx, `INSERT INTO credentials (id, holder_id, kind, token_hash, grants, bounded)
		VALUES (gen_random_uuid(), $1, 'bot_token', $2, '{messages.post}', true) RETURNING id`,
		botID, []byte(uuid.NewString())).Scan(&tokenID); err != nil {
		f.t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `UPDATE scheduled_events SET credential_id = $1 WHERE message_id = $2`, tokenID, card.Id); err != nil {
		f.t.Fatal(err)
	}
	due := dbgen.ListDueEventStartsRow{
		MessageID: card.Id, ChannelID: f.channel.ID, CredentialID: &tokenID,
		AuthorID: botID, AuthorKind: string(authctx.KindBot),
	}
	return due, startOf(card).Add(30 * time.Minute)
}

// A bot's start line is judged again under the channel's lock: a token
// the event no longer records, or a post policy that changed since the
// check, rolls the claim back for the next run instead of posting or
// skipping on a stale answer.
func TestBotEventStartIsRecheckedUnderTheLock(t *testing.T) {
	fixture := newSystemRows(t)
	ctx := context.Background()
	botID, _ := fixture.botInSpace("caretaker")

	// The token the event records changed after the run listed it.
	due, at := fixture.eventByBot(botID)
	listed := due
	listed.CredentialID = nil
	if outcome, err := fixture.svc.deliverEventStart(ctx, listed, at); err != nil || outcome != eventStartGone {
		t.Fatalf("a stale listing: %v, %v, want it left for the next run", outcome, err)
	}
	if fixture.startHandled(due.MessageID) {
		t.Fatal("a stale listing claimed the start")
	}
	if outcome, err := fixture.svc.deliverEventStart(ctx, due, at); err != nil || outcome != eventStartDelivered {
		t.Fatalf("the next run: %v, %v, want the line", outcome, err)
	}

	// The channel became an announcement channel between the check and
	// the lock.
	due, at = fixture.eventByBot(botID)
	held, release := fixture.lockChannelFor(fixture.channel.ID)
	type result struct {
		outcome eventStartOutcome
		err     error
	}
	done := make(chan result, 1)
	go func() {
		outcome, err := fixture.svc.deliverEventStart(ctx, due, at)
		done <- result{outcome, err}
	}()
	time.Sleep(settleFor)
	if _, err := held.UpdateChannel(ctx, dbgen.UpdateChannelParams{ID: fixture.channel.ID, PostPolicy: new(postPolicyAdmins)}); err != nil {
		t.Fatal(err)
	}
	release()
	if got := <-done; got.err != nil || got.outcome != eventStartGone {
		t.Fatalf("a policy changed under the check: %v, %v, want it left for the next run", got.outcome, got.err)
	}
	if fixture.startHandled(due.MessageID) {
		t.Error("a policy changed under the check claimed the start")
	}
}

// A bot's reminder is judged again under the channel's lock: the channel
// became an announcement channel while the run waited for it, so the
// claim rolls back and the reminder waits for the next run, unposted.
func TestBotReminderIsRecheckedUnderTheLock(t *testing.T) {
	fixture := newSystemRows(t)
	ctx := context.Background()
	botID, _ := fixture.botInSpace("caretaker")
	var tokenID, reminderID string
	if err := fixture.pool.QueryRow(ctx, `INSERT INTO credentials (id, holder_id, kind, token_hash, grants, bounded)
		VALUES (gen_random_uuid(), $1, 'bot_token', $2, '{messages.post}', true) RETURNING id`,
		botID, []byte(uuid.NewString())).Scan(&tokenID); err != nil {
		t.Fatal(err)
	}
	if err := fixture.pool.QueryRow(ctx, `INSERT INTO reminders (id, channel_id, user_id, content, remind_at, credential_id)
		VALUES (gen_random_uuid(), $1, $2, 'Bins out', now(), $3) RETURNING id`,
		fixture.channel.ID, botID, tokenID).Scan(&reminderID); err != nil {
		t.Fatal(err)
	}
	due := dbgen.ListDueRemindersRow{
		ID: reminderID, ChannelID: fixture.channel.ID, UserID: botID, Content: "Bins out", CredentialID: &tokenID,
	}

	held, release := fixture.lockChannelFor(fixture.channel.ID)
	type result struct {
		outcome reminderOutcome
		err     error
	}
	done := make(chan result, 1)
	go func() {
		outcome, err := fixture.svc.deliverReminder(ctx, due, time.Now())
		done <- result{outcome, err}
	}()
	time.Sleep(settleFor)
	if _, err := held.UpdateChannel(ctx, dbgen.UpdateChannelParams{ID: fixture.channel.ID, PostPolicy: new(postPolicyAdmins)}); err != nil {
		t.Fatal(err)
	}
	release()
	if got := <-done; got.err != nil || got.outcome != reminderGone {
		t.Fatalf("a policy changed under the check: %v, %v, want it left for the next run", got.outcome, got.err)
	}
	var waiting int
	if err := fixture.pool.QueryRow(ctx, `SELECT count(*) FROM reminders WHERE id = $1`, reminderID).Scan(&waiting); err != nil {
		t.Fatal(err)
	}
	if waiting != 1 {
		t.Error("a policy changed under the check claimed the reminder")
	}
	var posted int
	if err := fixture.pool.QueryRow(ctx, `SELECT count(*) FROM messages WHERE channel_id = $1 AND kind = $2`,
		fixture.channel.ID, kindReminder).Scan(&posted); err != nil {
		t.Fatal(err)
	}
	if posted != 0 {
		t.Errorf("%d reminder rows posted, want none", posted)
	}
}
