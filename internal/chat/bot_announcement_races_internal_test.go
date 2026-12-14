package chat

import (
	"context"
	"errors"
	"fmt"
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
			ID: f.botTokenFor(botID, grants...), Kind: authctx.CredentialBotToken, Grants: grants,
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
	fixture := newBotRows(t)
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

// kindedUsers is tableUsers that also says which accounts are bots and
// which bots are stopped, as auth's directory does.
type kindedUsers struct{ tableUsers }

func (users kindedUsers) GetUsers(ctx context.Context, ids []string) ([]UserRecord, error) {
	records, err := users.tableUsers.GetUsers(ctx, ids)
	if err != nil {
		return nil, err
	}
	for index := range records {
		var kind string
		if err := users.pool.QueryRow(ctx, `SELECT kind, deactivated_at IS NULL AND EXISTS (
				SELECT 1 FROM users creator WHERE creator.id = users.created_by AND creator.deactivated_at IS NOT NULL)
			FROM users WHERE id = $1`, records[index].ID).Scan(&kind, &records[index].Stopped); err != nil {
			return nil, err
		}
		records[index].Kind = authctx.IdentityKind(kind)
	}
	return records, nil
}

// newBotRows is the fixture with auth's view of bots and their tokens.
func newBotRows(t *testing.T) *systemRows {
	t.Helper()
	fixture := newSystemRows(t)
	fixture.svc.users = kindedUsers{tableUsers{fixture.pool}}
	fixture.svc.UseBotTokens(tableTokens{fixture.pool})
	return fixture
}

// tableTokens reads bot tokens with auth's own queries, standing in for
// auth behind the BotTokens port.
type tableTokens struct{ pool *pgxpool.Pool }

func (tableTokens) DeleteDeadTokens(context.Context, string) error { return nil }

// BotToken answers as auth's does: from the credential and its bounds,
// whether or not its bot runs.
func (tokens tableTokens) BotToken(ctx context.Context, id string) (authctx.Credential, string, bool, error) {
	rows, err := dbgen.New(tokens.pool).GetBotCredentials(ctx, []string{id})
	if err != nil {
		return authctx.Credential{}, "", false, err
	}
	if len(rows) != 1 || rows[0].Kind != string(authctx.CredentialBotToken) {
		return authctx.Credential{}, "", false, nil
	}
	return authctx.Credential{
		ID: rows[0].ID, Kind: authctx.CredentialBotToken, Grants: actionsOf(rows[0].Grants), Bounded: true, Spaces: rows[0].BoundSpaces,
	}, rows[0].HolderID, true, nil
}

func actionsOf(grants []string) []authctx.Action {
	out := make([]authctx.Action, len(grants))
	for index, grant := range grants {
		out[index] = authctx.Action(grant)
	}
	return out
}

func (tableTokens) RunningBotTokenIn(ctx context.Context, tx pgx.Tx, id string) (authctx.Credential, string, bool, error) {
	row, err := dbgen.New(tx).GetRunningBotToken(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return authctx.Credential{}, "", false, nil
	}
	if err != nil {
		return authctx.Credential{}, "", false, err
	}
	return authctx.Credential{
		ID: row.ID, Kind: authctx.CredentialBotToken, Grants: actionsOf(row.Grants), Bounded: true, Spaces: row.BoundSpaces,
	}, row.HolderID, true, nil
}

// botTokenFor mints a bot token carrying grants (messages.post when
// none are named), bound to the bot's membership of the fixture's space.
func (f *systemRows) botTokenFor(botID string, grants ...authctx.Action) string {
	f.t.Helper()
	ctx := context.Background()
	names := []string{string(authctx.MessagesPost)}
	if len(grants) > 0 {
		names = names[:0]
		for _, grant := range grants {
			names = append(names, string(grant))
		}
	}
	var tokenID string
	if err := f.pool.QueryRow(ctx, `INSERT INTO credentials (id, holder_id, kind, token_hash, grants, bounded)
		VALUES (gen_random_uuid(), $1, 'bot_token', $2, $3, true) RETURNING id`,
		botID, []byte(uuid.NewString()), names).Scan(&tokenID); err != nil {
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
		MessageID: card.Id, ChannelID: f.channel.ID, AuthorID: botID, AuthorKind: string(authctx.KindBot),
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

// A bot's start line is decided under the channel's lock, on
// everything as it reads then: a policy changed or a creator
// deactivated while the run waited is a final refusal (claimed, no
// line, nobody told); with nothing changed the line goes in.
func TestBotEventStartIsDecidedUnderTheLock(t *testing.T) {
	fixture := newBotRows(t)
	ctx := context.Background()
	botID, _ := fixture.botInSpace("caretaker")
	deliver := func(due dbgen.ListDueEventStartsRow, at time.Time, want eventStartOutcome) {
		t.Helper()
		outcome, err := fixture.svc.deliverEventStart(ctx, due, at)
		if err != nil || outcome != want {
			t.Fatalf("%s: %v, %v, want %v", due.MessageID, outcome, err, want)
		}
	}

	// Nothing changed: the line goes in.
	due, at := fixture.eventByBot(botID)
	deliver(due, at, eventStartDelivered)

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

// A bot's reminder is decided under the channel's lock: a policy
// changed or a creator deactivated while the run waited drops it,
// unposted, and nobody is told.
func TestBotReminderIsDecidedUnderTheLock(t *testing.T) {
	fixture := newBotRows(t)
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

// A bot's reminder in a voice channel's chat, with voice turned off for
// the space since: the one decision refuses it, as a post there is
// refused, so it is dropped and not kept to be tried again, and a
// reminder after it in the same run is still delivered.
func TestBotReminderInHiddenVoiceChatIsDropped(t *testing.T) {
	fixture := newBotRows(t)
	ctx := context.Background()
	botID, _ := fixture.botInSpace("caretaker")
	room := fixture.voiceRoom("hangout", false)
	waiting := func(channelID, content, at string) {
		t.Helper()
		if _, err := fixture.pool.Exec(ctx, `INSERT INTO reminders (id, channel_id, user_id, content, remind_at, credential_id)
			VALUES (gen_random_uuid(), $1, $2, $3, now() - $4::interval, $5)`,
			channelID, botID, content, at, fixture.botTokenFor(botID)); err != nil {
			t.Fatal(err)
		}
	}
	waiting(room, "Unmute first", "2 minutes")
	waiting(fixture.channel.ID, "Bins out", "1 minute")
	if _, err := fixture.pool.Exec(ctx, `UPDATE spaces SET voice_enabled = false WHERE id = $1`, fixture.spaceID); err != nil {
		t.Fatal(err)
	}
	report, err := fixture.svc.DeliverReminders(ctx, time.Now())
	if err != nil || report.Delivered != 1 || report.Dropped != 1 || report.Failed != 0 {
		t.Fatalf("the run: %+v, %v; want one delivered and one dropped", report, err)
	}
	if again, err := fixture.svc.DeliverReminders(ctx, time.Now()); err != nil || again != (ReminderReport{}) {
		t.Errorf("the next run: %+v, %v; want nothing left", again, err)
	}
}

// Closing a poll, cancelling an event and pinning are judged again under
// the channel's lock for a bot: one without the announcement grant that
// was let through while the channel was ordinary is refused when the
// channel became an announcement channel while it waited, and writes no
// row.
func TestBotRowsAreJudgedUnderTheLock(t *testing.T) {
	fixture := newBotRows(t)
	botID, bot := fixture.botInSpace("caretaker", authctx.MessagesPost, authctx.ChannelsManage)
	change := fixture.changesWhileWaiting(botID)[0]
	paths := []struct {
		name string
		make func() string
		act  func(id string) error
	}{
		{"close poll", func() string {
			return fixture.poll(bot, &chatv1.CreatePollRequest{Question: "Friday?", Options: []string{"Yes", "No"}}).Id
		}, func(id string) error {
			_, err := fixture.svc.ClosePoll(bot, connect.NewRequest(&chatv1.ClosePollRequest{MessageId: id}))
			return err
		}},
		{"cancel event", func() string { return fixture.event(bot, &chatv1.CreateEventRequest{}).Id }, func(id string) error {
			_, err := fixture.svc.CancelEvent(bot, connect.NewRequest(&chatv1.CancelEventRequest{MessageId: id}))
			return err
		}},
		{"pin", func() string {
			return fixture.send(bot, &chatv1.SendMessageRequest{Content: "the gate is open"}).Id
		}, func(id string) error {
			_, err := fixture.svc.SetMessagePinned(bot, connect.NewRequest(&chatv1.SetMessagePinnedRequest{MessageId: id, Pinned: true}))
			return err
		}},
	}
	for _, path := range paths {
		id := path.make()
		rows := len(fixture.systemRowsIn(fixture.channel.ID))
		err := fixture.whileHeld(func() error { return path.act(id) }, change)
		if connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s while the channel became an announcement channel: %v, want permission_denied", path.name, err)
		}
		// The policy change itself writes no row: it went straight in.
		if got := len(fixture.systemRowsIn(fixture.channel.ID)); got != rows {
			t.Errorf("%s: %d system rows, want %d", path.name, got, rows)
		}
		fixture.undo(change)
	}
}

// The refusals in the one decision that turn on whose token it is and
// where the bot is, for a reminder and for an event start line: a token
// that is another bot's; a bot taken out of the private channel; and a
// bot removed from the space and added back, whose old token's bound
// went with the old membership.
func TestBotLaterRowsNeedTheBotsOwnTokenAndPlace(t *testing.T) {
	fixture := newBotRows(t)
	ctx := context.Background()
	cases := []struct {
		name  string
		setup func(botID string) (channelID, tokenID string)
	}{
		{"another bot's token", func(botID string) (string, string) {
			otherID, _ := fixture.botInSpace("other-" + botID[:8])
			return fixture.channel.ID, fixture.botTokenFor(otherID)
		}},
		{"out of the private channel", func(botID string) (string, string) {
			room := fixture.privateChannel("room-"+botID[:8], botID)
			if _, err := fixture.pool.Exec(ctx, `DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2`, room, botID); err != nil {
				t.Fatal(err)
			}
			return room, fixture.botTokenFor(botID)
		}},
		{"removed and added back", func(botID string) (string, string) {
			tokenID := fixture.botTokenFor(botID)
			if err := fixture.svc.RemoveBotMember(ctx, fixture.spaceID, botID); err != nil {
				t.Fatal(err)
			}
			if err := fixture.svc.AddBotMember(ctx, fixture.spaceID, botID); err != nil {
				t.Fatal(err)
			}
			return fixture.channel.ID, tokenID
		}},
	}
	for index, tc := range cases {
		// Each case its own bot, for the reminder and for the event.
		reminderBot, _ := fixture.botInSpace(fmt.Sprintf("reminder-%d", index))
		channelID, tokenID := tc.setup(reminderBot)
		var reminderID string
		if err := fixture.pool.QueryRow(ctx, `INSERT INTO reminders (id, channel_id, user_id, content, remind_at, credential_id)
			VALUES (gen_random_uuid(), $1, $2, 'Bins out', now(), $3) RETURNING id`, channelID, reminderBot, tokenID).Scan(&reminderID); err != nil {
			t.Fatal(err)
		}
		due := dbgen.ListDueRemindersRow{ID: reminderID, ChannelID: channelID, UserID: reminderBot, Content: "Bins out", CredentialID: &tokenID}
		if outcome, err := fixture.svc.deliverReminder(ctx, due, time.Now()); err != nil || outcome != reminderDropped {
			t.Errorf("%s, a reminder: %v, %v, want dropped", tc.name, outcome, err)
		}

		eventBot, _ := fixture.botInSpace(fmt.Sprintf("event-%d", index))
		channelID, tokenID = tc.setup(eventBot)
		card := fixture.event(fixture.ada, &chatv1.CreateEventRequest{ChannelId: channelID})
		if _, err := fixture.pool.Exec(ctx, `UPDATE scheduled_events SET credential_id = $1 WHERE message_id = $2`, tokenID, card.Id); err != nil {
			t.Fatal(err)
		}
		event := dbgen.ListDueEventStartsRow{MessageID: card.Id, ChannelID: channelID, AuthorID: eventBot, AuthorKind: string(authctx.KindBot)}
		if outcome, err := fixture.svc.deliverEventStart(ctx, event, startOf(card).Add(30*time.Minute)); err != nil || outcome != eventStartSkipped {
			t.Errorf("%s, an event: %v, %v, want skipped", tc.name, outcome, err)
		}
		if len(fixture.startLines(channelID)) != 0 {
			t.Errorf("%s, an event: a start line was posted", tc.name)
		}
	}
}
