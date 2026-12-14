package app_test

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
)

const (
	integrationService = "stoop.integrations.v1.IntegrationService/"
	instanceService    = "stoop.instance.v1.InstanceService/"
)

// creatorSite is a server where casey owns it and ada is a second admin
// who made a bot with everything a bot acts through: a token, an
// incoming webhook, and a mention trigger delivering to a receiver.
// casey has a bot of their own with a token.
type creatorSite struct {
	*harness
	pool                 *pgxpool.Pool
	casey, ada           string
	adaID                string
	space, general       string
	bot, token, hookURL  string
	caseyBot, caseyToken string
	receiver             *receiver
}

func newCreatorSite(t *testing.T) *creatorSite {
	t.Helper()
	site, pool := remindersHarness(t)
	made := &creatorSite{harness: site, pool: pool, receiver: newReceiver(t)}
	made.casey, made.ada = site.person("casey"), site.person("ada")
	made.adaID = site.userID(made.ada)
	site.rpc(made.casey, instanceService+"SetUserRole", map[string]any{"userId": made.adaID, "role": "INSTANCE_ROLE_ADMIN"}).expect(t, "ok")
	site.rpc(made.casey, instanceService+"UpdateSettings", map[string]any{"webhooksAllowPrivateTargets": true}).expect(t, "ok")
	made.space, made.general = site.space(made.casey, "The Stoop")
	site.join(made.ada, site.invite(made.casey, made.space))

	made.bot = site.bot(made.ada, "helper")
	site.addBot(made.ada, made.bot, made.space)
	made.token = site.botToken(made.ada, made.bot, made.space, "space.read", "messages.read", "messages.post")
	_, made.hookURL = site.hook(made.ada, made.bot, made.general, "alerts")
	site.rpc(made.ada, integrationService+"CreateOutgoing", map[string]any{
		"spaceId": made.space, "name": "receiver", "url": made.receiver.srv.URL,
		"eventTypes": []string{"message.mentioned"}, "mentionUserId": made.bot,
	}).expect(t, "ok")

	made.caseyBot = site.bot(made.casey, "sentry")
	site.addBot(made.casey, made.caseyBot, made.space)
	made.caseyToken = site.botToken(made.casey, made.caseyBot, made.space, "space.read", "messages.read", "messages.post")
	return made
}

// remind sets a reminder as ada's bot, which must be running to.
func (s *creatorSite) remind(text string) {
	s.t.Helper()
	remindIn(s.harness, s.token, s.general, text, time.Hour).expect(s.t, "ok")
}

// reminderPosted makes every waiting reminder due, waits for the
// delivery job to take them all, and reports whether the one with this
// text was posted in the channel; one that was not was dropped.
func (s *creatorSite) reminderPosted(text string) bool {
	s.t.Helper()
	ctx := context.Background()
	if _, err := s.pool.Exec(ctx, `UPDATE reminders SET remind_at = now() - interval '1 minute'`); err != nil {
		s.t.Fatal(err)
	}
	if _, err := s.pool.Exec(ctx, `UPDATE job_schedules SET next_due = now() WHERE kind = 'deliver_reminders'`); err != nil {
		s.t.Fatal(err)
	}
	until := time.Now().Add(15 * time.Second)
	for {
		var waiting int
		if err := s.pool.QueryRow(ctx, `SELECT count(*) FROM reminders`).Scan(&waiting); err != nil {
			s.t.Fatal(err)
		}
		if waiting == 0 {
			break
		}
		if time.Now().After(until) {
			s.t.Fatalf("%d reminders still wait after the delivery job should have run", waiting)
		}
		time.Sleep(100 * time.Millisecond)
	}
	for _, message := range s.messages(s.casey, s.general) {
		if content, _ := message["content"].(string); strings.Contains(content, text) {
			return true
		}
	}
	return false
}

// wantRuns checks everything ada's bot acts through works: a call with
// its token, a post to its webhook, a mention delivered, and a reminder
// it set posted when due.
func (s *creatorSite) wantRuns(when string) {
	s.t.Helper()
	s.send(s.token, s.general, "token "+when).expect(s.t, "ok")
	s.post(s.hookURL, "text/plain", "hook "+when).expectStatus(s.t, http.StatusOK)
	s.send(s.casey, s.general, "<@u:"+s.bot+":helper> "+when).expect(s.t, "ok")
	if got := s.receiver.next(s.t); got.headers.Get("Stoop-Event") != "message.mentioned" {
		s.t.Errorf("%s: the mention arrived as %s", when, got.headers.Get("Stoop-Event"))
	}
	s.remind("due " + when)
	if !s.reminderPosted("due " + when) {
		s.t.Errorf("%s: the bot's due reminder was not posted", when)
	}
}

// wantDoesNotRun checks none of it works: the token is refused as a
// deactivated account's is, the webhook answers as an unknown one, no
// mention is delivered, and the reminder waiting (set while the bot
// ran) is dropped unposted.
func (s *creatorSite) wantDoesNotRun(when, waitingReminder string) {
	s.t.Helper()
	s.send(s.token, s.general, "token "+when).expect(s.t, "unauthenticated")
	s.post(s.hookURL, "text/plain", "hook "+when).expectStatus(s.t, http.StatusNotFound)
	s.send(s.casey, s.general, "<@u:"+s.bot+":helper> "+when).expect(s.t, "ok")
	s.receiver.none(s.t)
	if s.reminderPosted(waitingReminder) {
		s.t.Errorf("%s: the reminder of a bot that does not run was posted", when)
	}
	// Dropped, not held: nothing waits for the bot to come back.
	var waiting int
	if err := s.pool.QueryRow(context.Background(), `SELECT count(*) FROM reminders`).Scan(&waiting); err != nil {
		s.t.Fatal(err)
	}
	if waiting != 0 {
		s.t.Errorf("%s: %d reminders still wait", when, waiting)
	}
}

// listedBot is the bot's row in ListBots, as the owner reads it.
func (s *creatorSite) listedBot(botID string) map[string]any {
	s.t.Helper()
	for _, row := range s.rpc(s.casey, integrationService+"ListBots", map[string]any{}).expect(s.t, "ok").list("bots") {
		if bot, _ := row.(map[string]any); bot["id"] == botID {
			return bot
		}
	}
	s.t.Fatalf("bot %s is not listed", botID)
	return nil
}

// wantDeactivatedForGood checks ada's bot reads as deactivated, not
// stopped, holds no token, and cannot be reactivated; casey's bot is as
// it was.
func (s *creatorSite) wantDeactivatedForGood() {
	s.t.Helper()
	bot := s.listedBot(s.bot)
	if bot["deactivatedAt"] == nil || bot["stopped"] == true || bot["tokens"] != nil {
		s.t.Errorf("ada's bot = %v, want deactivated, not stopped, with no tokens", bot)
	}
	s.rpc(s.casey, instanceService+"SetUserActive", map[string]any{"userId": s.bot, "active": true}).
		expect(s.t, "failed_precondition", "a deactivated bot can't be reactivated")
	if bot := s.listedBot(s.bot); bot["deactivatedAt"] == nil {
		s.t.Errorf("ada's bot was reactivated: %v", bot)
	}
	s.rpc(s.casey, integrationService+"CreateBotToken", map[string]any{
		"botUserId": s.bot, "name": "again", "spaceId": s.space, "permissions": perms([]string{"messages.post"}),
	}).expect(s.t, "failed_precondition", "deactivated")
	s.wantOthersUntouched()
}

// wantOthersUntouched checks casey's bot still runs.
func (s *creatorSite) wantOthersUntouched() {
	s.t.Helper()
	if bot := s.listedBot(s.caseyBot); bot["deactivatedAt"] != nil || bot["stopped"] == true {
		s.t.Errorf("casey's bot = %v, want active", bot)
	}
	s.send(s.caseyToken, s.general, "sentry here").expect(s.t, "ok")
}

// creatorOf reads a "created by" reference as id and handle.
func creatorOf(value any) (id, username string) {
	creator, _ := value.(map[string]any)
	id, _ = creator["id"].(string)
	username, _ = creator["username"].(string)
	return id, username
}

// A bot, its tokens and its webhooks each say who created them, with
// the name a screen shows.
func TestE2EBotCreatorsAreReturned(t *testing.T) {
	site := newCreatorSite(t)
	caseyID := site.userID(site.casey)

	created := site.rpc(site.ada, integrationService+"CreateBot", map[string]any{"username": "second", "displayName": "Second"}).expect(t, "ok")
	if id, username := creatorOf(created.body["bot"].(map[string]any)["creator"]); id != site.adaID || username != "ada" {
		t.Errorf("CreateBot's creator = %s @%s, want ada", id, username)
	}
	// casey mints a token for ada's bot: the bot is ada's, the token casey's.
	minted := site.rpc(site.casey, integrationService+"CreateBotToken", map[string]any{
		"botUserId": site.bot, "name": "from casey", "spaceId": site.space, "permissions": perms([]string{"messages.post"}),
	}).expect(t, "ok")
	if id, _ := creatorOf(minted.body["token"].(map[string]any)["creator"]); id != caseyID {
		t.Errorf("CreateBotToken's creator = %s, want casey", id)
	}
	bot := site.listedBot(site.bot)
	if id, username := creatorOf(bot["creator"]); id != site.adaID || username != "ada" {
		t.Errorf("the listed bot's creator = %s @%s, want ada", id, username)
	}
	tokens, _ := bot["tokens"].([]any)
	if len(tokens) != 2 {
		t.Fatalf("the bot's tokens = %v, want two", tokens)
	}
	for _, row := range tokens {
		token, _ := row.(map[string]any)
		want := site.adaID
		if token["name"] == "from casey" {
			want = caseyID
		}
		if id, _ := creatorOf(token["creator"]); id != want {
			t.Errorf("token %v: creator %s, want %s", token["name"], id, want)
		}
	}

	// A hook is its creator's, whoever made the bot it posts as.
	deploys := site.rpc(site.casey, integrationService+"CreateIncoming", map[string]any{
		"channelId": site.general, "name": "Deploys", "botUserId": site.bot,
	}).expect(t, "ok")
	if id, username := creatorOf(deploys.body["webhook"].(map[string]any)["creator"]); id != caseyID || username != "casey" {
		t.Errorf("CreateIncoming's creator = %s @%s, want casey", id, username)
	}
	outgoing := site.rpc(site.casey, integrationService+"CreateOutgoing", map[string]any{
		"spaceId": site.space, "name": "audit", "url": site.receiver.srv.URL, "eventTypes": []string{"member.joined"},
	}).expect(t, "ok")
	if id, _ := creatorOf(outgoing.body["webhook"].(map[string]any)["creator"]); id != caseyID {
		t.Errorf("CreateOutgoing's creator = %s, want casey", id)
	}
	renamed := site.rpc(site.ada, integrationService+"UpdateOutgoing", map[string]any{"id": outgoing.str("webhook.id"), "name": "audit log"}).expect(t, "ok")
	if id, _ := creatorOf(renamed.body["webhook"].(map[string]any)["creator"]); id != caseyID {
		t.Errorf("after another admin's edit the creator = %s, want casey still", id)
	}

	listed := site.rpc(site.ada, integrationService+"ListWebhooks", map[string]any{"spaceId": site.space}).expect(t, "ok")
	wantIncoming := map[string]string{"alerts": site.adaID, "Deploys": caseyID}
	for _, row := range listed.list("incoming") {
		hook, _ := row.(map[string]any)
		if id, _ := creatorOf(hook["creator"]); id != wantIncoming[hook["name"].(string)] {
			t.Errorf("incoming hook %v: creator %s", hook["name"], id)
		}
	}
	wantOutgoing := map[string]string{"receiver": site.adaID, "audit log": caseyID}
	for _, row := range listed.list("outgoing") {
		hook, _ := row.(map[string]any)
		if id, _ := creatorOf(hook["creator"]); id != wantOutgoing[hook["name"].(string)] {
			t.Errorf("outgoing hook %v: creator %s", hook["name"], id)
		}
	}
}

// Deactivating the creator stops their bot on every path and writes
// nothing of the bot's; reactivating the creator resumes it, and
// nothing else does.
func TestE2ECreatorDeactivatedStopsTheirBot(t *testing.T) {
	site := newCreatorSite(t)
	site.wantRuns("before")
	site.remind("set before the stop")

	site.rpc(site.casey, instanceService+"SetUserActive", map[string]any{"userId": site.adaID, "active": false}).expect(t, "ok")
	bot := site.listedBot(site.bot)
	if tokens, _ := bot["tokens"].([]any); bot["stopped"] != true || bot["deactivatedAt"] != nil || len(tokens) != 1 {
		t.Errorf("the stopped bot = %v, want stopped, not deactivated, its token kept", bot)
	}
	site.wantDoesNotRun("while stopped", "set before the stop")
	// It is not deactivated, so reactivating it succeeds and changes
	// nothing: it stays stopped.
	site.rpc(site.casey, instanceService+"SetUserActive", map[string]any{"userId": site.bot, "active": true}).expect(t, "ok")
	if bot := site.listedBot(site.bot); bot["stopped"] != true {
		t.Errorf("after reactivating a stopped bot it reads %v, want stopped still", bot)
	}
	site.send(site.token, site.general, "still stopped").expect(t, "unauthenticated")
	site.wantOthersUntouched()

	site.rpc(site.casey, instanceService+"SetUserActive", map[string]any{"userId": site.adaID, "active": true}).expect(t, "ok")
	if bot := site.listedBot(site.bot); bot["stopped"] == true || bot["deactivatedAt"] != nil {
		t.Errorf("the resumed bot = %v, want active", bot)
	}
	site.wantRuns("after")
}

// Each way a creator stops being an active server admin for good
// deactivates their bot for good: deleting their own account, losing
// the role through the RPC, and through `stoop admin demote`.
func TestE2ECreatorGoneDeactivatesTheirBotForGood(t *testing.T) {
	changes := []struct {
		name  string
		apply func(site *creatorSite)
		// again makes the person an admin again, where that is possible.
		again func(site *creatorSite)
	}{
		{name: "deletes their own account", apply: func(site *creatorSite) {
			site.rpc(site.ada, "stoop.auth.v1.AuthService/DeleteAccount", map[string]any{"password": password}).expect(site.t, "ok")
		}},
		{name: "demoted through the RPC", apply: func(site *creatorSite) {
			site.rpc(site.casey, instanceService+"SetUserRole", map[string]any{"userId": site.adaID, "role": "INSTANCE_ROLE_MEMBER"}).expect(site.t, "ok")
		}, again: func(site *creatorSite) {
			site.rpc(site.casey, instanceService+"SetUserRole", map[string]any{"userId": site.adaID, "role": "INSTANCE_ROLE_ADMIN"}).expect(site.t, "ok")
		}},
		{name: "demoted from the command line", apply: func(site *creatorSite) {
			// What `stoop admin demote` runs: auth on the same database.
			if _, err := auth.New(site.pool, auth.Options{}).SetRoleByUsername(context.Background(), "ada", authctx.RoleMember); err != nil {
				site.t.Fatal(err)
			}
		}, again: func(site *creatorSite) {
			if _, err := auth.New(site.pool, auth.Options{}).SetRoleByUsername(context.Background(), "ada", authctx.RoleAdmin); err != nil {
				site.t.Fatal(err)
			}
		}},
	}
	for _, change := range changes {
		t.Run(change.name, func(t *testing.T) {
			site := newCreatorSite(t)
			site.wantRuns("before")
			site.remind("set before the end")

			change.apply(site)
			site.wantDoesNotRun("after", "set before the end")
			site.wantDeactivatedForGood()
			if id, _ := creatorOf(site.listedBot(site.bot)["creator"]); id != site.adaID {
				t.Errorf("the bot's creator after the change = %s, want ada still", id)
			}
			if change.again == nil {
				return
			}
			change.again(site)
			site.wantDoesNotRun("after they are an admin again", "nothing waits")
			site.wantDeactivatedForGood()
		})
	}
}

// Handing the server on leaves the previous owner an admin: their bot
// and the new owner's run as before.
func TestE2EOwnershipTransferLeavesBotsRunning(t *testing.T) {
	site := newCreatorSite(t)
	site.rpc(site.casey, instanceService+"TransferOwnership", map[string]any{"userId": site.adaID}).expect(t, "ok")
	site.wantRuns("after the hand-over")
	site.wantOthersUntouched()
}

// An admin deactivating a bot is permanent too, while its creator is an
// active admin.
func TestE2EDeactivatedBotStaysDeactivated(t *testing.T) {
	site := newCreatorSite(t)
	site.remind("set before the end")
	site.rpc(site.casey, integrationService+"DeactivateBot", map[string]any{"id": site.bot}).expect(t, "ok")
	site.wantDoesNotRun("after", "set before the end")
	site.wantDeactivatedForGood()
	// A person is reactivated as before.
	site.rpc(site.casey, instanceService+"SetUserActive", map[string]any{"userId": site.adaID, "active": false}).expect(t, "ok")
	site.rpc(site.casey, instanceService+"SetUserActive", map[string]any{"userId": site.adaID, "active": true}).expect(t, "ok")
	site.rpc("", "stoop.auth.v1.AuthService/Login", map[string]any{"username": "ada", "password": password}).expect(t, "ok")
}

// An incoming webhook never makes a bot: it names one that runs and is
// in the hook's space, and each other case is refused on the bot field.
func TestE2EIncomingWebhookRequiresAnExistingBot(t *testing.T) {
	site := newCreatorSite(t)
	create := func(botID string) reply {
		request := map[string]any{"channelId": site.general, "name": "Deploys"}
		if botID != "" {
			request["botUserId"] = botID
		}
		return site.rpc(site.casey, integrationService+"CreateIncoming", request)
	}
	bots := func() int {
		return len(site.rpc(site.casey, integrationService+"ListBots", map[string]any{}).expect(t, "ok").list("bots"))
	}
	before := bots()
	outside := site.harness.bot(site.casey, "outside")
	retired := site.harness.bot(site.casey, "retired")
	site.addBot(site.casey, retired, site.space)
	site.rpc(site.casey, integrationService+"DeactivateBot", map[string]any{"id": retired}).expect(t, "ok")

	refusals := map[string]reply{
		"no bot":                  create("").expect(t, "invalid_argument", "choose the bot this webhook posts as"),
		"a deactivated bot":       create(retired).expect(t, "failed_precondition", "that bot is deactivated"),
		"a bot outside the space": create(outside).expect(t, "failed_precondition", "that bot isn't in this space"),
	}
	// Ada's bot is stopped while she is deactivated, and takes a hook
	// again once she is back.
	site.rpc(site.casey, instanceService+"SetUserActive", map[string]any{"userId": site.adaID, "active": false}).expect(t, "ok")
	refusals["a stopped bot"] = create(site.bot).expect(t, "failed_precondition", "that bot's owner is deactivated")
	for what, refusal := range refusals {
		if refusal.field() != "bot_user_id" {
			t.Errorf("%s: refused on %q, want bot_user_id", what, refusal.field())
		}
	}
	if got := bots(); got != before+2 {
		t.Errorf("%d bots after the refusals, want the %d there were and the two this test made", got, before)
	}
	site.rpc(site.casey, instanceService+"SetUserActive", map[string]any{"userId": site.adaID, "active": true}).expect(t, "ok")
	create(site.bot).expect(t, "ok")
	if got := bots(); got != before+2 {
		t.Errorf("creating a hook made a bot: %d bots", got)
	}
}
