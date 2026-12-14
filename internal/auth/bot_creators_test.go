package auth_test

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/events"
)

// creatorFixture is a server with casey, its owner, and ada, a second
// admin, each with one bot holding one token.
type creatorFixture struct {
	pool               *pgxpool.Pool
	svc                *auth.Service
	voice              *voiceSpy
	casey, ada         context.Context
	caseyID, adaID     string
	caseyBot, adaBot   auth.Bot
	caseyToken, adaTok string
	// space is where every bot token is bound, and joined when each bot
	// became a member of it, which a token is minted under.
	space  string
	joined map[string]time.Time
}

func newCreatorFixture(t *testing.T) *creatorFixture {
	t.Helper()
	pool := dbtest.New(t)
	fixture := &creatorFixture{pool: pool, svc: auth.New(pool, auth.Options{Argon2Params: testArgon2}), voice: &voiceSpy{}, joined: map[string]time.Time{}}
	fixture.svc.UseVoiceEviction(fixture.voice)
	fixture.casey, _ = signIn(t, fixture.svc, "casey", "correct horse battery")
	fixture.ada, _ = signIn(t, fixture.svc, "ada", "correct horse battery")
	fixture.caseyID, fixture.adaID = authctx.UserID(fixture.casey), authctx.UserID(fixture.ada)
	if _, err := fixture.svc.SetAccountRole(context.Background(), fixture.adaID, authctx.RoleAdmin); err != nil {
		t.Fatal(err)
	}
	fixture.space = uuid.NewString()
	if _, err := pool.Exec(context.Background(), `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Porch', $2)`, fixture.space, fixture.caseyID); err != nil {
		t.Fatal(err)
	}
	fixture.caseyBot, fixture.caseyToken = fixture.bot(t, "caseybot", fixture.caseyID)
	fixture.adaBot, fixture.adaTok = fixture.bot(t, "adabot", fixture.adaID)
	return fixture
}

// bot makes a bot for the creator and mints it a token.
func (f *creatorFixture) bot(t *testing.T, username, creatorID string) (auth.Bot, string) {
	t.Helper()
	ctx := context.Background()
	bot, err := f.svc.CreateBot(ctx, username, username, creatorID)
	if err != nil {
		t.Fatal(err)
	}
	// A token is bound to the bot's membership of the space.
	var joined time.Time
	if err := f.pool.QueryRow(ctx,
		`INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, 'bot', 'bot') RETURNING joined_at`,
		f.space, bot.ID).Scan(&joined); err != nil {
		t.Fatal(err)
	}
	f.joined[bot.ID] = joined
	_, secret, err := f.svc.MintCredential(ctx, auth.MintBotCredential{
		HolderID: bot.ID, Kind: authctx.CredentialBotToken, Name: "probe",
		Grants: []authctx.Action{authctx.MessagesPost}, CreatedBy: creatorID, SpaceID: f.space, MemberSince: joined,
	})
	if err != nil {
		t.Fatal(err)
	}
	return bot, secret
}

// verifies is whether the token is accepted; a refusal must be the
// answer a deactivated account's token gets.
func (f *creatorFixture) verifies(t *testing.T, token string) bool {
	t.Helper()
	_, err := f.svc.VerifyToken(context.Background(), token)
	if err != nil && !errors.Is(err, authctx.ErrNoSession) {
		t.Fatalf("verify: %v, want a token accepted or refused as no session", err)
	}
	return err == nil
}

// standing is the bot as GetBot reports it and how many credentials it
// holds.
func (f *creatorFixture) standing(t *testing.T, botID string) (deactivated, stopped bool, credentials int64) {
	t.Helper()
	ctx := context.Background()
	bot, err := f.svc.GetBot(ctx, botID)
	if err != nil {
		t.Fatal(err)
	}
	held, err := f.svc.BotCredentials(ctx, []string{botID}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return bot.DeactivatedAt != nil, bot.Stopped, int64(len(held))
}

// wantRetired checks a bot is deactivated for good: no credentials, its
// token refused, and reactivating it refused.
func (f *creatorFixture) wantRetired(t *testing.T, bot auth.Bot, token string) {
	t.Helper()
	if deactivated, stopped, credentials := f.standing(t, bot.ID); !deactivated || stopped || credentials != 0 {
		t.Errorf("%s: deactivated %v, stopped %v, %d credentials; want deactivated with none", bot.Username, deactivated, stopped, credentials)
	}
	if f.verifies(t, token) {
		t.Errorf("%s's token still verifies", bot.Username)
	}
	f.wantNoReactivation(t, bot)
}

// wantNoReactivation checks reactivating the deactivated bot is refused
// with the one sentence and leaves it deactivated.
func (f *creatorFixture) wantNoReactivation(t *testing.T, bot auth.Bot) {
	t.Helper()
	_, err := f.svc.SetAccountActive(context.Background(), bot.ID, true)
	var refusal *connect.Error
	if !errors.As(err, &refusal) || refusal.Code() != connect.CodeFailedPrecondition || refusal.Message() != "a deactivated bot can't be reactivated" {
		t.Errorf("reactivating %s: %v, want the refusal", bot.Username, err)
	}
	if deactivated, _, _ := f.standing(t, bot.ID); !deactivated {
		t.Errorf("%s was reactivated", bot.Username)
	}
}

// wantUntouched checks a bot runs as it did: active, its token accepted.
func (f *creatorFixture) wantUntouched(t *testing.T, bot auth.Bot, token string) {
	t.Helper()
	if deactivated, stopped, credentials := f.standing(t, bot.ID); deactivated || stopped || credentials != 1 {
		t.Errorf("%s: deactivated %v, stopped %v, %d credentials; want active with its token", bot.Username, deactivated, stopped, credentials)
	}
	if !f.verifies(t, token) {
		t.Errorf("%s's token is refused", bot.Username)
	}
}

// A bot records its creator, who must be an active server admin.
func TestBotCreatorIsRecordedAndMustBeAnActiveAdmin(t *testing.T) {
	fixture := newCreatorFixture(t)
	ctx := context.Background()
	if fixture.adaBot.CreatedBy != fixture.adaID || fixture.caseyBot.CreatedBy != fixture.caseyID {
		t.Errorf("creators = %s and %s", fixture.adaBot.CreatedBy, fixture.caseyBot.CreatedBy)
	}
	listed, err := fixture.svc.ListBots(ctx)
	if err != nil || len(listed) != 2 || listed[0].CreatedBy != fixture.caseyID || listed[1].CreatedBy != fixture.adaID {
		t.Errorf("ListBots = %+v, %v", listed, err)
	}
	creds, err := fixture.svc.BotCredentials(ctx, []string{fixture.adaBot.ID}, nil)
	if err != nil || len(creds) != 1 || creds[0].CreatedBy != fixture.adaID {
		t.Errorf("ada's bot's credentials = %+v, %v", creds, err)
	}

	bea, _ := signIn(t, fixture.svc, "bea", "correct horse battery")
	for what, creatorID := range map[string]string{
		"a member": authctx.UserID(bea), "a bot": fixture.adaBot.ID, "nobody": "", "an unknown id": "0193e1a0-0000-7000-8000-000000000000",
	} {
		if _, err := fixture.svc.CreateBot(ctx, "refused", "Refused", creatorID); codeOf(err) != connect.CodeFailedPrecondition {
			t.Errorf("a bot created by %s: %v, want failed_precondition", what, err)
		}
	}
	if _, err := fixture.svc.SetAccountActive(ctx, fixture.adaID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.CreateBot(ctx, "refused", "Refused", fixture.adaID); codeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("a bot created by a deactivated admin: %v, want failed_precondition", err)
	}
}

// Deactivating the creator stops their bots and writes nothing of
// theirs; reactivating the creator resumes them. The bots leave voice
// with the creator and nobody is put back.
func TestDeactivatedCreatorStopsTheirBots(t *testing.T) {
	fixture := newCreatorFixture(t)
	ctx := context.Background()
	fixture.wantUntouched(t, fixture.adaBot, fixture.adaTok)

	if _, err := fixture.svc.SetAccountActive(ctx, fixture.adaID, false); err != nil {
		t.Fatal(err)
	}
	if deactivated, stopped, credentials := fixture.standing(t, fixture.adaBot.ID); deactivated || !stopped || credentials != 1 {
		t.Errorf("ada's bot: deactivated %v, stopped %v, %d credentials; want stopped, nothing revoked", deactivated, stopped, credentials)
	}
	if fixture.verifies(t, fixture.adaTok) {
		t.Error("a stopped bot's token verifies")
	}
	users, err := fixture.svc.GetPublicUsers(ctx, []string{fixture.adaBot.ID, fixture.caseyBot.ID, fixture.adaID})
	if err != nil {
		t.Fatal(err)
	}
	for _, user := range users {
		if user.Stopped != (user.ID == fixture.adaBot.ID) {
			t.Errorf("%s: stopped = %v", user.Username, user.Stopped)
		}
	}
	if want := []string{fixture.adaID, fixture.adaBot.ID}; !slices.Equal(fixture.voice.evicted, want) {
		t.Errorf("evicted %v, want ada and her bot %v", fixture.voice.evicted, want)
	}
	fixture.wantUntouched(t, fixture.caseyBot, fixture.caseyToken)

	// A report's deactivation, retried, evicts the bot again.
	if err := fixture.svc.EnsureDeactivated(ctx, fixture.adaID); err != nil {
		t.Fatal(err)
	}
	if len(fixture.voice.evicted) != 4 || fixture.voice.evicted[3] != fixture.adaBot.ID {
		t.Errorf("after a retried deactivation evicted %v", fixture.voice.evicted)
	}

	if _, err := fixture.svc.SetAccountActive(ctx, fixture.adaID, true); err != nil {
		t.Fatal(err)
	}
	fixture.wantUntouched(t, fixture.adaBot, fixture.adaTok)
	if len(fixture.voice.evicted) != 4 {
		t.Errorf("reactivation evicted: %v", fixture.voice.evicted)
	}
}

// Losing the admin role deactivates the person's bots for good, through
// the RPC's path and the command's; another admin's bots are untouched,
// and making the person an admin again brings nothing back.
func TestDemotedCreatorsBotsAreDeactivatedForGood(t *testing.T) {
	demotions := map[string]func(fixture *creatorFixture) error{
		"SetAccountRole": func(fixture *creatorFixture) error {
			_, err := fixture.svc.SetAccountRole(context.Background(), fixture.adaID, authctx.RoleMember)
			return err
		},
		"stoop admin demote": func(fixture *creatorFixture) error {
			_, err := fixture.svc.SetRoleByUsername(context.Background(), "ada", authctx.RoleMember)
			return err
		},
	}
	for name, demote := range demotions {
		t.Run(name, func(t *testing.T) {
			fixture := newCreatorFixture(t)
			ctx := context.Background()
			bus := events.NewInProcBus()
			fixture.svc.UseBus(bus)
			sub := bus.Subscribe(events.UserTopic(fixture.adaBot.ID))
			defer sub.Close()

			if err := demote(fixture); err != nil {
				t.Fatal(err)
			}
			fixture.wantRetired(t, fixture.adaBot, fixture.adaTok)
			fixture.wantUntouched(t, fixture.caseyBot, fixture.caseyToken)
			// Out of voice everywhere, once: no eviction per revoked token.
			if want := []string{fixture.adaBot.ID}; !slices.Equal(fixture.voice.evicted, want) || len(fixture.voice.evictedFromSpace) != 0 {
				t.Errorf("evicted %v and per space %v, want ada's bot alone, once", fixture.voice.evicted, fixture.voice.evictedFromSpace)
			}
			select {
			case event := <-sub.Events():
				if event.GetCredentialRevoked() == nil {
					t.Errorf("published %v, want the bot's credential revoked", event)
				}
			case <-time.After(2 * time.Second):
				t.Error("the bot's revoked credential was not announced")
			}

			if _, err := fixture.svc.SetAccountRole(ctx, fixture.adaID, authctx.RoleAdmin); err != nil {
				t.Fatal(err)
			}
			fixture.wantRetired(t, fixture.adaBot, fixture.adaTok)
		})
	}
}

// An admin deleting their own account takes their bots with it, for
// good, and nobody else's.
func TestDeletedCreatorsBotsAreDeactivatedForGood(t *testing.T) {
	fixture := newCreatorFixture(t)
	if _, err := fixture.svc.DeleteAccount(fixture.ada, connect.NewRequest(&authv1.DeleteAccountRequest{})); err != nil {
		t.Fatal(err)
	}
	fixture.wantRetired(t, fixture.adaBot, fixture.adaTok)
	fixture.wantUntouched(t, fixture.caseyBot, fixture.caseyToken)
	if want := []string{fixture.adaBot.ID}; !slices.Equal(fixture.voice.evicted, want) {
		t.Errorf("evicted %v, want ada's bot alone", fixture.voice.evicted)
	}
	if bot, err := fixture.svc.GetBot(context.Background(), fixture.adaBot.ID); err != nil || bot.CreatedBy != fixture.adaID {
		t.Errorf("the deleted creator is no longer recorded: %+v, %v", bot, err)
	}
}

// A deactivated bot is never reactivated, whatever its creator's
// standing; a deactivated person still is.
func TestADeactivatedBotIsNeverReactivated(t *testing.T) {
	fixture := newCreatorFixture(t)
	ctx := context.Background()
	if err := fixture.svc.DeactivateBot(ctx, fixture.adaBot.ID); err != nil {
		t.Fatal(err)
	}
	// Its creator is an active admin.
	fixture.wantRetired(t, fixture.adaBot, fixture.adaTok)
	// Deactivated.
	if _, err := fixture.svc.SetAccountActive(ctx, fixture.adaID, false); err != nil {
		t.Fatal(err)
	}
	fixture.wantNoReactivation(t, fixture.adaBot)
	// Reactivated: a person comes back, and the bot stays as it was.
	if summary, err := fixture.svc.SetAccountActive(ctx, fixture.adaID, true); err != nil || summary.DeactivatedAt != nil {
		t.Fatalf("reactivating a person: %+v, %v", summary, err)
	}
	fixture.wantRetired(t, fixture.adaBot, fixture.adaTok)
	// Demoted.
	if _, err := fixture.svc.SetAccountRole(ctx, fixture.adaID, authctx.RoleMember); err != nil {
		t.Fatal(err)
	}
	fixture.wantNoReactivation(t, fixture.adaBot)
	// Deleted. Her deactivation ended her session, so she signs in again.
	fixture.ada, _ = signIn(t, fixture.svc, "ada", "correct horse battery")
	if _, err := fixture.svc.DeleteAccount(fixture.ada, connect.NewRequest(&authv1.DeleteAccountRequest{})); err != nil {
		t.Fatal(err)
	}
	fixture.wantNoReactivation(t, fixture.adaBot)
	// A bot that is not deactivated has nothing to reactivate: the call
	// succeeds and changes nothing, for an active bot and for a stopped
	// one, which resumes only with its creator.
	if _, err := fixture.svc.SetAccountActive(ctx, fixture.caseyBot.ID, true); err != nil {
		t.Errorf("reactivating an active bot: %v, want a no-op", err)
	}
	fixture.wantUntouched(t, fixture.caseyBot, fixture.caseyToken)
	second, _ := signIn(t, fixture.svc, "bea", "correct horse battery")
	beaID := authctx.UserID(second)
	if _, err := fixture.svc.SetAccountRole(ctx, beaID, authctx.RoleAdmin); err != nil {
		t.Fatal(err)
	}
	beaBot, beaToken := fixture.bot(t, "beabot", beaID)
	if _, err := fixture.svc.SetAccountActive(ctx, beaID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.svc.SetAccountActive(ctx, beaBot.ID, true); err != nil {
		t.Errorf("reactivating a stopped bot: %v, want a no-op", err)
	}
	if deactivated, stopped, _ := fixture.standing(t, beaBot.ID); deactivated || !stopped || fixture.verifies(t, beaToken) {
		t.Error("reactivating a stopped bot changed it: it must stay stopped, its token refused")
	}
	if _, err := fixture.svc.SetAccountActive(ctx, beaID, true); err != nil {
		t.Fatal(err)
	}
	fixture.wantUntouched(t, beaBot, beaToken)
}

// Handing the server on leaves the previous owner an admin, so their
// bots run as before.
func TestOwnershipTransferLeavesBotsRunning(t *testing.T) {
	fixture := newCreatorFixture(t)
	if _, err := fixture.svc.TransferOwnership(context.Background(), fixture.caseyID, fixture.adaID); err != nil {
		t.Fatal(err)
	}
	fixture.wantUntouched(t, fixture.caseyBot, fixture.caseyToken)
	fixture.wantUntouched(t, fixture.adaBot, fixture.adaTok)
	if len(fixture.voice.evicted) != 0 {
		t.Errorf("a hand-over evicted %v", fixture.voice.evicted)
	}
}

// failWrites installs a trigger that refuses the given write to users,
// to fail one half of a transaction.
func failWrites(t *testing.T, pool *pgxpool.Pool, name, when string) {
	t.Helper()
	for _, statement := range []string{
		`CREATE OR REPLACE FUNCTION refuse_for_test() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'refused for the test'; END $$ LANGUAGE plpgsql`,
		`CREATE TRIGGER ` + name + ` BEFORE UPDATE ON users FOR EACH ROW WHEN (` + when + `) EXECUTE FUNCTION refuse_for_test()`,
	} {
		if _, err := pool.Exec(context.Background(), statement); err != nil {
			t.Fatal(err)
		}
	}
}

// The person's change and their bots' end are one transaction: when
// either write fails, neither stands. Each case fails one half, for a
// demotion and for a deletion.
func TestCreatorChangeAndBotsCommitTogether(t *testing.T) {
	changes := map[string]func(fixture *creatorFixture) error{
		"demotion": func(fixture *creatorFixture) error {
			_, err := fixture.svc.SetAccountRole(context.Background(), fixture.adaID, authctx.RoleMember)
			return err
		},
		"deletion": func(fixture *creatorFixture) error {
			_, err := fixture.svc.DeleteAccount(fixture.ada, connect.NewRequest(&authv1.DeleteAccountRequest{}))
			return err
		},
	}
	failures := map[string]string{
		// The bots are written first, so this fails after they are.
		"the person's write fails": `OLD.kind = 'person' AND (NEW.role <> OLD.role OR NEW.deleted_at IS NOT NULL)`,
		"the bots' write fails":    `OLD.kind = 'bot' AND NEW.deactivated_at IS NOT NULL`,
	}
	for changeName, change := range changes {
		for failureName, when := range failures {
			t.Run(changeName+"/"+failureName, func(t *testing.T) {
				fixture := newCreatorFixture(t)
				failWrites(t, fixture.pool, "refuse_one_half", when)
				if err := change(fixture); err == nil {
					t.Fatal("the change went through a failing write")
				}
				fixture.wantUntouched(t, fixture.adaBot, fixture.adaTok)
				var role string
				var deleted, deactivated bool
				if err := fixture.pool.QueryRow(context.Background(),
					`SELECT role, deleted_at IS NOT NULL, deactivated_at IS NOT NULL FROM users WHERE id = $1`, fixture.adaID).
					Scan(&role, &deleted, &deactivated); err != nil {
					t.Fatal(err)
				}
				if role != "admin" || deleted || deactivated {
					t.Errorf("ada after the failed change: role %s, deleted %v, deactivated %v; want an active admin", role, deleted, deactivated)
				}
				if len(fixture.voice.evicted) != 0 {
					t.Errorf("a failed change evicted %v", fixture.voice.evicted)
				}
			})
		}
	}
}

// The bots leave voice even when the caller hung up once the
// deactivation committed: their list is read detached from the request.
func TestBotsLeaveVoiceAfterTheCallerHungUp(t *testing.T) {
	fixture := newCreatorFixture(t)
	ctx, hangUp := context.WithCancel(context.Background())
	defer hangUp()
	// The person's own eviction comes first, after the commit.
	fixture.voice.onEvict = hangUp
	if _, err := fixture.svc.SetAccountActive(ctx, fixture.adaID, false); err != nil && !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if want := []string{fixture.adaID, fixture.adaBot.ID}; !slices.Equal(fixture.voice.evicted, want) {
		t.Errorf("evicted %v, want ada and her bot %v", fixture.voice.evicted, want)
	}
}

// A demotion racing bot creation, token minting and a reactivation of
// the still-active bot leaves nothing that works: every bot the demoted person created is deactivated and none of
// them holds a credential, whichever side went first. Run under -race.
func TestDemotionRacesBotCreationAndMinting(t *testing.T) {
	fixture := newCreatorFixture(t)
	ctx := context.Background()
	for round := range 8 {
		if _, err := fixture.svc.SetAccountRole(ctx, fixture.adaID, authctx.RoleAdmin); err != nil {
			t.Fatal(err)
		}
		bot, _ := fixture.bot(t, "racer"+strconv.Itoa(round), fixture.adaID)
		stop := make(chan struct{})
		var workers sync.WaitGroup
		// One worker mints tokens for ada's bot, one makes her more bots,
		// one "reactivates" the bot while it is still active, each until
		// told to stop; refusals are expected once she is demoted.
		workers.Add(3)
		go func() {
			defer workers.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				_, _ = fixture.svc.SetAccountActive(ctx, bot.ID, true)
			}
		}()
		go func() {
			defer workers.Done()
			for attempt := 0; ; attempt++ {
				select {
				case <-stop:
					return
				default:
				}
				_, _, _ = fixture.svc.MintCredential(ctx, auth.MintBotCredential{
					HolderID: bot.ID, Kind: authctx.CredentialBotToken, Name: "probe",
					Grants: []authctx.Action{authctx.MessagesPost}, CreatedBy: fixture.adaID, SpaceID: fixture.space, MemberSince: fixture.joined[bot.ID],
				})
			}
		}()
		go func() {
			defer workers.Done()
			for attempt := 0; ; attempt++ {
				select {
				case <-stop:
					return
				default:
				}
				name := "spawn" + strconv.Itoa(round) + "x" + strconv.Itoa(attempt)
				_, _ = fixture.svc.CreateBot(ctx, name, name, fixture.adaID)
			}
		}()
		time.Sleep(time.Duration(round) * 3 * time.Millisecond)
		if _, err := fixture.svc.SetAccountRole(ctx, fixture.adaID, authctx.RoleMember); err != nil {
			t.Fatal(err)
		}
		// Let both workers try against the demoted creator before stopping.
		time.Sleep(10 * time.Millisecond)
		close(stop)
		workers.Wait()

		var active, credentials int
		if err := fixture.pool.QueryRow(ctx,
			`SELECT count(*) FILTER (WHERE bot.deactivated_at IS NULL),
			        (SELECT count(*) FROM credentials c JOIN users holder ON holder.id = c.holder_id WHERE holder.created_by = $1)
			 FROM users bot WHERE bot.created_by = $1`, fixture.adaID).Scan(&active, &credentials); err != nil {
			t.Fatal(err)
		}
		if active != 0 || credentials != 0 {
			t.Fatalf("round %d: after the demotion %d of ada's bots are active and they hold %d credentials; want none", round, active, credentials)
		}
	}
	fixture.wantUntouched(t, fixture.caseyBot, fixture.caseyToken)
}
