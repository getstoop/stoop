package integrations

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect"

	integrationsv1 "github.com/getstoop/stoop/gen/stoop/integrations/v1"
	"github.com/getstoop/stoop/internal/apierr/apierrtest"
)

// translateMessage is a message.created for the fixture's channel.
func (f *fixture) translateMessage(t *testing.T, content string) OutgoingEvent {
	t.Helper()
	out, ok := f.svc.translate(context.Background(), message(f.channel, f.space, content))
	if !ok {
		t.Fatal("message not translated")
	}
	return out
}

func (f *fixture) countRows(t *testing.T, query string, args ...any) int64 {
	t.Helper()
	var count int64
	if err := f.pool.QueryRow(context.Background(), query, args...).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

// The subscriber's whole job per event: one fan-out job in the space's
// lane, in the order the events came, and no delivery rows.
func TestSubscriberQueuesOneFanOutPerEvent(t *testing.T) {
	f, endpoint := outgoingFixture(t)
	for _, path := range []string{"/one", "/two", "/three"} {
		f.createOutgoing(t, endpoint.srv.URL+path, []string{EventMessageCreated}, "")
	}
	for _, content := range []string{"first", "second"} {
		if err := f.svc.enqueue(context.Background(), f.translateMessage(t, content)); err != nil {
			t.Fatal(err)
		}
	}
	fanOuts := f.jobs.takeFanOuts()
	if len(fanOuts) != 2 || f.jobs.pending() != 0 {
		t.Fatalf("queued %d fan-outs and %d other jobs, want 2 and none", len(fanOuts), f.jobs.pending())
	}
	for _, job := range fanOuts {
		if job.lane != f.space || job.inTx {
			t.Errorf("fan-out %+v", job)
		}
	}
	if fanOuts[0].sequence >= fanOuts[1].sequence {
		t.Errorf("lane sequences %d then %d", fanOuts[0].sequence, fanOuts[1].sequence)
	}
	if rows := f.countRows(t, `SELECT count(*) FROM webhook_deliveries`); rows != 0 {
		t.Errorf("the subscriber wrote %d delivery rows", rows)
	}
}

// The subscriber's sequence follows the order events were read even when
// their clocks disagree.
func TestNextSequenceNeverGoesBack(t *testing.T) {
	var sub subscriber
	at := time.Now()
	first := sub.nextSequence(at)
	second := sub.nextSequence(at.Add(-1))
	third := sub.nextSequence(at)
	if first != at.UnixNano() || second != first+1 || third != second+1 {
		t.Errorf("sequences %d %d %d", first, second, third)
	}
}

// A fan-out writes a row and a job per matching hook, each hook's
// sequences in the order of the events.
func TestFanOutQueuesEachHookInEventOrder(t *testing.T) {
	f, endpoint := outgoingFixture(t)
	hookIDs := map[string]bool{}
	for _, path := range []string{"/one", "/two", "/three"} {
		hook, _ := f.createOutgoing(t, endpoint.srv.URL+path, []string{EventMessageCreated}, "")
		hookIDs[hook.Id] = true
	}
	contents := []string{"first", "second", "third"}
	for _, content := range contents {
		f.enqueue(t, f.translateMessage(t, content))
	}
	if f.jobs.pending() != len(hookIDs)*len(contents) {
		t.Fatalf("%d deliveries queued, want %d", f.jobs.pending(), len(hookIDs)*len(contents))
	}
	seen := map[string]int64{}
	for f.jobs.pending() > 0 {
		job := f.jobs.pop(t)
		if !hookIDs[job.args.HookID] || !job.inTx {
			t.Fatalf("delivery %+v", job)
		}
		seen[job.args.HookID]++
		if job.sequence != seen[job.args.HookID] {
			t.Errorf("hook %s: sequence %d, want %d", job.args.HookID, job.sequence, seen[job.args.HookID])
		}
		if res := f.deliver(t, job, 1); !res.Delivered {
			t.Fatalf("delivery: %+v", res)
		}
	}
	for hookID := range hookIDs {
		logged := f.listDeliveries(t, hookID)
		if len(logged) != len(contents) {
			t.Errorf("hook %s logged %d deliveries", hookID, len(logged))
		}
	}
}

// A fan-out that fails part-way leaves no row, no job and no spent
// sequence; its retry delivers to every hook from sequence 1.
func TestFailedFanOutLeavesNothing(t *testing.T) {
	f, endpoint := outgoingFixture(t)
	f.createOutgoing(t, endpoint.srv.URL+"/first", []string{EventMessageCreated}, "")
	second, _ := f.createOutgoing(t, endpoint.srv.URL+"/second", []string{EventMessageCreated}, "")
	if err := f.svc.enqueue(context.Background(), f.translateMessage(t, "all or nothing")); err != nil {
		t.Fatal(err)
	}
	fanOuts := f.jobs.takeFanOuts()
	if len(fanOuts) != 1 {
		t.Fatalf("%d fan-outs queued", len(fanOuts))
	}

	queueDown := errors.New("the queue is down")
	f.jobs.refuse = queueDown
	f.jobs.refuseLane = second.Id
	if err := f.svc.FanOutWebhookEvent(context.Background(), fanOuts[0].event); !errors.Is(err, queueDown) {
		t.Fatalf("fan-out with one lane refused: %v", err)
	}
	if pending := f.jobs.pending(); pending != 0 {
		t.Errorf("%d deliveries queued by a failed fan-out", pending)
	}
	if rows := f.countRows(t, `SELECT count(*) FROM webhook_deliveries`); rows != 0 {
		t.Errorf("%d delivery rows left by a failed fan-out", rows)
	}
	if spent := f.countRows(t, `SELECT count(*) FROM outgoing_webhooks WHERE sequence <> 0`); spent != 0 {
		t.Errorf("%d hooks spent a sequence on a failed fan-out", spent)
	}

	f.jobs.refuse = nil
	if err := f.svc.FanOutWebhookEvent(context.Background(), fanOuts[0].event); err != nil {
		t.Fatal(err)
	}
	if results := f.drain(t); len(results) != 2 {
		t.Fatalf("retry delivered %d", len(results))
	}
	for _, got := range endpoint.deliveries() {
		if got.headers.Get("Stoop-Sequence") != "1" {
			t.Errorf("retry's sequence %q, want 1", got.headers.Get("Stoop-Sequence"))
		}
	}
}

// A fan-out run again after it committed (its outcome was never written)
// queues nothing twice and spends no sequence.
func TestCommittedFanOutRunAgainQueuesNothing(t *testing.T) {
	f, endpoint := outgoingFixture(t)
	f.createOutgoing(t, endpoint.srv.URL+"/one", []string{EventMessageCreated}, "")
	f.createOutgoing(t, endpoint.srv.URL+"/two", []string{EventMessageCreated}, "")
	event := f.translateMessage(t, "once only")
	if event.EventID == "" {
		t.Fatal("the translated event has no id")
	}
	for range 2 {
		if err := f.svc.FanOutWebhookEvent(context.Background(), event); err != nil {
			t.Fatal(err)
		}
	}
	if pending := f.jobs.pending(); pending != 2 {
		t.Errorf("%d deliveries queued, want one per hook", pending)
	}
	if rows := f.countRows(t, `SELECT count(*) FROM webhook_deliveries`); rows != 2 {
		t.Errorf("%d delivery rows, want one per hook", rows)
	}
	if spent := f.countRows(t, `SELECT count(*) FROM outgoing_webhooks WHERE sequence <> 1`); spent != 0 {
		t.Errorf("%d hooks spent a sequence on the second run", spent)
	}
}

// A hook deleted while its space's fan-out is under way fails that
// attempt whole; the retry delivers to the hook that is left, once.
func TestHookDeletedMidFanOutFailsTheAttemptAndTheRetryDelivers(t *testing.T) {
	f, endpoint := outgoingFixture(t)
	kept, _ := f.createOutgoing(t, endpoint.srv.URL+"/kept", []string{EventMessageCreated}, "")
	deleted, _ := f.createOutgoing(t, endpoint.srv.URL+"/deleted", []string{EventMessageCreated}, "")
	event := f.translateMessage(t, "during the delete")
	f.jobs.onEnqueueInTx = func(lane string) {
		if lane != kept.Id {
			return
		}
		f.jobs.onEnqueueInTx = nil
		if _, err := f.svc.DeleteWebhook(f.admin, connect.NewRequest(&integrationsv1.DeleteWebhookRequest{Id: deleted.Id})); err != nil {
			t.Errorf("delete mid-fan-out: %v", err)
		}
	}

	if err := f.svc.FanOutWebhookEvent(context.Background(), event); err == nil {
		t.Fatal("a fan-out whose hook vanished under it succeeded")
	}
	if pending := f.jobs.pending(); pending != 0 {
		t.Errorf("%d deliveries queued by the failed attempt", pending)
	}
	if rows := f.countRows(t, `SELECT count(*) FROM webhook_deliveries`); rows != 0 {
		t.Errorf("%d delivery rows left by the failed attempt", rows)
	}

	if err := f.svc.FanOutWebhookEvent(context.Background(), event); err != nil {
		t.Fatalf("retry: %v", err)
	}
	if results := f.drain(t); len(results) != 1 || !results[0].Delivered {
		t.Fatalf("retry delivered %+v", results)
	}
	if logged := f.listDeliveries(t, kept.Id); len(logged) != 1 || logged[0].Sequence != 1 {
		t.Errorf("the kept hook's log after the retry: %+v", logged)
	}
}

// A hook that stops wanting the event between the subscriber and the
// fan-out gets nothing; the hook that still wants it does.
func TestFanOutReadsTheHooksAtItsOwnTime(t *testing.T) {
	f, endpoint := outgoingFixture(t)
	changed, _ := f.createOutgoing(t, endpoint.srv.URL+"/changed", []string{EventMessageCreated}, "")
	kept, _ := f.createOutgoing(t, endpoint.srv.URL+"/kept", []string{EventMessageCreated}, "")
	if err := f.svc.enqueue(context.Background(), f.translateMessage(t, "after the change")); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(context.Background(), `UPDATE outgoing_webhooks SET event_types = $2 WHERE id = $1`,
		changed.Id, []string{EventMemberJoined}); err != nil {
		t.Fatal(err)
	}
	f.fanOut(t)
	if f.jobs.pending() != 1 {
		t.Fatalf("%d deliveries queued, want the kept hook's", f.jobs.pending())
	}
	if job := f.jobs.pop(t); job.args.HookID != kept.Id {
		t.Errorf("queued for hook %s, want %s", job.args.HookID, kept.Id)
	}
	if logged := f.listDeliveries(t, changed.Id); len(logged) != 0 {
		t.Errorf("the changed hook logged %d deliveries", len(logged))
	}
}

// A fan-out found queued while outgoing is off writes nothing.
func TestFanOutWithOutgoingOffWritesNothing(t *testing.T) {
	f, endpoint := outgoingFixture(t)
	f.createOutgoing(t, endpoint.srv.URL+"/hook", []string{EventMessageCreated}, "")
	if err := f.svc.enqueue(context.Background(), f.translateMessage(t, "before the switch")); err != nil {
		t.Fatal(err)
	}
	f.policy.outgoing = false
	f.fanOut(t)
	if f.jobs.pending() != 0 || f.countRows(t, `SELECT count(*) FROM webhook_deliveries`) != 0 {
		t.Error("a fan-out with outgoing off queued a delivery")
	}
}

// A message that mentions the bot is one delivery to each hook: typed
// message.created for a hook that takes every message, the mention
// trigger ticked or not, and message.mentioned for a hook that takes
// only mentions. A message without the mention skips the mention-only
// hook.
func TestMentionedMessageIsOneDeliveryPerHook(t *testing.T) {
	fixture, endpoint := outgoingFixture(t)
	bot := fixture.spaceBot(t, "helper")
	both := fixture.mentionHook(t, endpoint.srv.URL+"/both", []string{EventMessageCreated, EventMessageMentioned}, "", bot.ID)
	mentionOnly := fixture.mentionHook(t, endpoint.srv.URL+"/mention", []string{EventMessageMentioned}, "", bot.ID)
	every, _ := fixture.createOutgoing(t, endpoint.srv.URL+"/every", []string{EventMessageCreated}, "")

	mention := message(fixture.channel, fixture.space, "hey "+personMention(bot.ID))
	mention.GetMessageCreated().MentionUserIds = []string{bot.ID}
	out, ok := fixture.svc.translate(context.Background(), mention)
	if !ok || out.Type != EventMessageCreated {
		t.Fatalf("the mention was translated as %v %+v", ok, out)
	}
	fixture.enqueue(t, out)
	// The fan-out run again finds each hook's delivery and adds none.
	if err := fixture.svc.FanOutWebhookEvent(context.Background(), out); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{both.Id: EventMessageCreated, mentionOnly.Id: EventMessageMentioned, every.Id: EventMessageCreated}
	if fixture.jobs.pending() != len(want) {
		t.Fatalf("%d deliveries queued, want one per hook", fixture.jobs.pending())
	}
	for fixture.jobs.pending() > 0 {
		job := fixture.jobs.pop(t)
		if job.args.Event != want[job.args.HookID] {
			t.Errorf("hook %s: delivered as %q, want %q", job.args.HookID, job.args.Event, want[job.args.HookID])
		}
		var body struct {
			Type string `json:"type"`
			Data struct {
				Content string `json:"content"`
			} `json:"data"`
		}
		if err := json.Unmarshal(job.args.Body, &body); err != nil {
			t.Fatal(err)
		}
		if body.Type != job.args.Event || body.Data.Content != "hey "+personMention(bot.ID) {
			t.Errorf("hook %s: body type %q, content %q", job.args.HookID, body.Type, body.Data.Content)
		}
	}
	for hookID, eventType := range want {
		if logged := fixture.listDeliveries(t, hookID); len(logged) != 1 || logged[0].EventType != eventType {
			t.Errorf("hook %s logged %+v, want one %s", hookID, logged, eventType)
		}
	}

	fixture.enqueueMessage(t, "nobody named")
	for fixture.jobs.pending() > 0 {
		if job := fixture.jobs.pop(t); job.args.HookID == mentionOnly.Id {
			t.Errorf("the mention-only hook got a message without a mention as %s", job.args.Event)
		}
	}
}

// A deactivated bot is still a member of its spaces, so a message can
// still mention it; its hook's mention trigger delivers nothing, while
// message.created goes out as ever. A failed read of the bot fails the
// fan-out, and its retry delivers.
func TestDeactivatedBotsMentionTriggerDoesNotFire(t *testing.T) {
	fixture, endpoint := outgoingFixture(t)
	bot := fixture.spaceBot(t, "helper")
	fixture.mentionHook(t, endpoint.srv.URL+"/mention", []string{EventMessageMentioned}, "", bot.ID)
	mentioned := func() OutgoingEvent {
		mention := message(fixture.channel, fixture.space, "hey "+personMention(bot.ID))
		mention.GetMessageCreated().MentionUserIds = []string{bot.ID}
		out, ok := fixture.svc.translate(context.Background(), mention)
		if !ok {
			t.Fatal("message not translated")
		}
		return out
	}
	// Queued while the bot was active, fanned out after it was not.
	if err := fixture.svc.enqueue(context.Background(), mentioned()); err != nil {
		t.Fatal(err)
	}
	// The bot is read before the fan-out's transaction opens: a read made
	// inside it would need a second connection while the first is held,
	// which a pool of two can't give two fan-outs at once.
	fixture.bots.onGet = func() {
		if held := fixture.pool.Stat().AcquiredConns(); held != 0 {
			t.Errorf("the bot was read with %d connections held", held)
		}
	}
	// The bot's state can't be read: the fan-out fails whole, and run
	// again with the bot readable and active it delivers.
	unreadable := errors.New("auth is down")
	fixture.bots.failGet = unreadable
	fanOuts := fixture.jobs.takeFanOuts()
	if len(fanOuts) != 1 {
		t.Fatalf("%d fan-outs queued", len(fanOuts))
	}
	if err := fixture.svc.FanOutWebhookEvent(context.Background(), fanOuts[0].event); !errors.Is(err, unreadable) {
		t.Fatalf("fan-out with the bot unreadable: %v", err)
	}
	if pending := fixture.jobs.pending(); pending != 0 {
		t.Fatalf("%d deliveries queued by the failed fan-out", pending)
	}
	fixture.bots.failGet = nil
	if err := fixture.svc.FanOutWebhookEvent(context.Background(), fanOuts[0].event); err != nil {
		t.Fatal(err)
	}
	if job := fixture.jobs.pop(t); job.args.Event != EventMessageMentioned || fixture.jobs.pending() != 0 {
		t.Fatalf("the retry delivered %s with %d more queued", job.args.Event, fixture.jobs.pending())
	}

	if err := fixture.bots.DeactivateBot(context.Background(), bot.ID); err != nil {
		t.Fatal(err)
	}
	if err := fixture.svc.enqueue(context.Background(), mentioned()); err != nil {
		t.Fatal(err)
	}
	fixture.fanOut(t)
	if pending := fixture.jobs.pending(); pending != 0 {
		t.Errorf("%d deliveries queued for a deactivated bot's mention", pending)
	}

	every := fixture.mentionHook(t, endpoint.srv.URL+"/every", []string{EventMessageCreated}, "", "")
	fixture.enqueue(t, mentioned())
	if fixture.jobs.pending() != 1 {
		t.Fatalf("%d deliveries queued, want message.created alone", fixture.jobs.pending())
	}
	if job := fixture.jobs.pop(t); job.args.HookID != every.Id || job.args.Event != EventMessageCreated {
		t.Errorf("delivered %s to hook %s", job.args.Event, job.args.HookID)
	}
}

// A message.mentioned delivery queued while its bot ran is not sent
// once the bot does not: it ends dead with the reason, the receiver
// hears nothing, the hook stays on, and it cannot be sent again by
// hand. A failed read of the bot is retried without using up a try. A
// message.created delivery of the same message is sent as ever.
func TestQueuedMentionDeliveryIsNotSentOnceItsBotStops(t *testing.T) {
	for name, stop := range map[string]func(bot *Bot){
		"stopped":     func(bot *Bot) { bot.Stopped = true },
		"deactivated": func(bot *Bot) { now := time.Now(); bot.DeactivatedAt = &now },
	} {
		t.Run(name, func(t *testing.T) {
			fixture, endpoint := outgoingFixture(t)
			bot := fixture.spaceBot(t, "helper")
			mentionOnly := fixture.mentionHook(t, endpoint.srv.URL+"/mention", []string{EventMessageMentioned}, "", bot.ID)
			both := fixture.mentionHook(t, endpoint.srv.URL+"/both", []string{EventMessageCreated, EventMessageMentioned}, "", bot.ID)
			mention := message(fixture.channel, fixture.space, "hey "+personMention(bot.ID))
			mention.GetMessageCreated().MentionUserIds = []string{bot.ID}
			out, ok := fixture.svc.translate(context.Background(), mention)
			if !ok {
				t.Fatal("message not translated")
			}
			fixture.enqueue(t, out)
			if fixture.jobs.pending() != 2 {
				t.Fatalf("%d deliveries queued, want one per hook", fixture.jobs.pending())
			}

			stopped := fixture.bots.bots[bot.ID]
			stop(&stopped)
			fixture.bots.bots[bot.ID] = stopped
			for fixture.jobs.pending() > 0 {
				job := fixture.jobs.pop(t)
				if job.args.HookID == both.Id {
					if res := fixture.deliver(t, job, 1); !res.Delivered {
						t.Errorf("the message.created delivery: %+v, want delivered", res)
					}
					continue
				}
				fixture.bots.failGet = errors.New("auth is down")
				if _, err := fixture.svc.DeliverWebhook(context.Background(), job.args, 1, testMaxAttempts); !NotSent(err) {
					t.Errorf("with the bot unreadable: %v, want an error from before the POST", err)
				}
				fixture.bots.failGet = nil
				if res := fixture.deliver(t, job, 1); !res.Dead || res.Delivered || res.Error != reasonBotNotRunning {
					t.Errorf("the message.mentioned delivery: %+v, want dead with the reason", res)
				}
			}
			if got := endpoint.deliveries(); len(got) != 1 || got[0].headers.Get("Stoop-Event") != EventMessageCreated {
				t.Errorf("the receiver heard %d deliveries, want the message.created alone", len(got))
			}
			logged := fixture.listDeliveries(t, mentionOnly.Id)
			if len(logged) != 1 || logged[0].FinishedAt == nil || logged[0].Error != reasonBotNotRunning || logged[0].StatusCode != nil {
				t.Fatalf("the log = %+v, want one finished row with the reason and no status", logged)
			}
			if disabled, reason := fixture.hook(t, mentionOnly.Id); disabled {
				t.Errorf("the hook was disabled: %s", reason)
			}

			_, err := fixture.svc.RedeliverDelivery(fixture.admin, connect.NewRequest(&integrationsv1.RedeliverDeliveryRequest{DeliveryId: logged[0].Id}))
			var refusal *connect.Error
			if !errors.As(err, &refusal) || refusal.Code() != connect.CodeFailedPrecondition || refusal.Message() != "this webhook's bot is not running" {
				t.Errorf("redelivering it: %v, want the refusal", err)
			}
			if fixture.jobs.pending() != 0 {
				t.Errorf("the refused redelivery queued %d jobs", fixture.jobs.pending())
			}

			// Running again (a stopped bot's creator is back): it can be sent.
			fixture.bots.bots[bot.ID] = bot
			if _, err := fixture.svc.RedeliverDelivery(fixture.admin, connect.NewRequest(&integrationsv1.RedeliverDeliveryRequest{DeliveryId: logged[0].Id})); err != nil {
				t.Fatal(err)
			}
			if results := fixture.drain(t); len(results) != 1 || !results[0].Delivered {
				t.Errorf("the redelivery once the bot runs: %+v", results)
			}
		})
	}
}

// A message.mentioned delivery that names no bot is not sent: it is
// ended as one whose bot does not run, though the bot runs.
func TestMentionDeliveryWithNoBotIsNotSent(t *testing.T) {
	fixture, endpoint := outgoingFixture(t)
	bot := fixture.spaceBot(t, "helper")
	fixture.mentionHook(t, endpoint.srv.URL+"/mention", []string{EventMessageMentioned}, "", bot.ID)
	mention := message(fixture.channel, fixture.space, "hey "+personMention(bot.ID))
	mention.GetMessageCreated().MentionUserIds = []string{bot.ID}
	out, ok := fixture.svc.translate(context.Background(), mention)
	if !ok {
		t.Fatal("message not translated")
	}
	fixture.enqueue(t, out)
	job := fixture.jobs.pop(t)
	job.args.MentionUserID = ""
	if res := fixture.deliver(t, job, 1); !res.Dead || res.Delivered || res.Error != reasonBotNotRunning {
		t.Errorf("the delivery with no bot: %+v, want dead with the reason", res)
	}
	if got := endpoint.deliveries(); len(got) != 0 {
		t.Errorf("the receiver heard %d deliveries, want none", len(got))
	}
}

// Dead deliveries ended because the bot does not run never disable the
// hook, however many there are.
func TestBotNotRunningNeverDisablesTheHook(t *testing.T) {
	fixture, endpoint := outgoingFixture(t)
	bot := fixture.spaceBot(t, "helper")
	hook := fixture.mentionHook(t, endpoint.srv.URL, []string{EventMessageMentioned}, "", bot.ID)
	queue := func() {
		mention := message(fixture.channel, fixture.space, "hey "+personMention(bot.ID))
		mention.GetMessageCreated().MentionUserIds = []string{bot.ID}
		out, ok := fixture.svc.translate(context.Background(), mention)
		if !ok {
			t.Fatal("message not translated")
		}
		fixture.enqueue(t, out)
	}
	for range deadToDisable {
		queue()
	}
	queue()
	stopped := bot
	stopped.Stopped = true
	fixture.bots.bots[bot.ID] = stopped
	for range deadToDisable {
		if res := fixture.deliver(t, fixture.jobs.pop(t), 1); !res.Dead {
			t.Fatalf("a stopped bot's delivery: %+v", res)
		}
	}
	// The bot is back and its receiver fails: one real dead delivery
	// after twenty unsent ones is not twenty failures in a row.
	fixture.bots.bots[bot.ID] = bot
	endpoint.status = []int{500, 500, 500, 500}
	if results := fixture.drain(t); len(results) != 1 || !results[0].Dead {
		t.Fatalf("the failing delivery: %+v", results)
	}
	if disabled, reason := fixture.hook(t, hook.Id); disabled {
		t.Errorf("the hook was disabled: %s", reason)
	}
}

// A queued message.mentioned delivery is judged by the bot whose
// mention made it, whatever the hook is changed to name afterwards:
// another bot that runs, or no bot at all. So is its redelivery.
func TestQueuedMentionDeliveryKeepsItsOwnBot(t *testing.T) {
	for name, change := range map[string]func(fixture *fixture, hookID, otherBotID string) *integrationsv1.UpdateOutgoingRequest{
		"the hook now names another bot": func(_ *fixture, hookID, otherBotID string) *integrationsv1.UpdateOutgoingRequest {
			return &integrationsv1.UpdateOutgoingRequest{Id: hookID, MentionUserId: &otherBotID}
		},
		"the hook no longer names a bot": func(_ *fixture, hookID, _ string) *integrationsv1.UpdateOutgoingRequest {
			return &integrationsv1.UpdateOutgoingRequest{Id: hookID, EventTypes: []string{EventMessageCreated}, SetEventTypes: true}
		},
	} {
		t.Run(name, func(t *testing.T) {
			fixture, endpoint := outgoingFixture(t)
			bot, other := fixture.spaceBot(t, "helper"), fixture.spaceBot(t, "other")
			hook := fixture.mentionHook(t, endpoint.srv.URL, []string{EventMessageMentioned}, "", bot.ID)
			mention := message(fixture.channel, fixture.space, "hey "+personMention(bot.ID))
			mention.GetMessageCreated().MentionUserIds = []string{bot.ID}
			out, ok := fixture.svc.translate(context.Background(), mention)
			if !ok {
				t.Fatal("message not translated")
			}
			fixture.enqueue(t, out)
			job := fixture.jobs.pop(t)
			if job.args.MentionUserID != bot.ID {
				t.Fatalf("the queued delivery records bot %q, want the mentioned one", job.args.MentionUserID)
			}

			if _, err := fixture.svc.UpdateOutgoing(fixture.admin, connect.NewRequest(change(fixture, hook.Id, other.ID))); err != nil {
				t.Fatal(err)
			}
			stopped := bot
			stopped.Stopped = true
			fixture.bots.bots[bot.ID] = stopped
			if res := fixture.deliver(t, job, 1); !res.Dead || res.Error != reasonBotNotRunning {
				t.Errorf("the delivery after the hook changed: %+v, want dead with the reason", res)
			}
			if got := endpoint.deliveries(); len(got) != 0 {
				t.Errorf("the receiver heard %d deliveries, want none", len(got))
			}
			logged := fixture.listDeliveries(t, hook.Id)
			if len(logged) != 1 {
				t.Fatalf("the log holds %d rows", len(logged))
			}
			_, err := fixture.svc.RedeliverDelivery(fixture.admin, connect.NewRequest(&integrationsv1.RedeliverDeliveryRequest{DeliveryId: logged[0].Id}))
			apierrtest.ExpectCode(t, err, connect.CodeFailedPrecondition, "redelivering a mention whose own bot is stopped")

			// Its own bot runs again: the redelivery goes out, and the copy
			// records the same bot.
			fixture.bots.bots[bot.ID] = bot
			if _, err := fixture.svc.RedeliverDelivery(fixture.admin, connect.NewRequest(&integrationsv1.RedeliverDeliveryRequest{DeliveryId: logged[0].Id})); err != nil {
				t.Fatal(err)
			}
			again := fixture.jobs.pop(t)
			if again.args.MentionUserID != bot.ID {
				t.Errorf("the redelivery records bot %q, want the original", again.args.MentionUserID)
			}
			if res := fixture.deliver(t, again, 1); !res.Delivered {
				t.Errorf("the redelivery once its bot runs: %+v", res)
			}
		})
	}
}
