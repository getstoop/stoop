package app_test

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// An outgoing hook POSTs signed events to a URL somebody else hosts. The
// receiver here is an httptest server; the pipeline behind it is the
// real bus subscriber and the real lease worker, started by the harness.

// delivery is one POST the receiver got.
type delivery struct {
	headers http.Header
	body    map[string]any
	raw     []byte
}

type receiver struct {
	srv    *httptest.Server
	got    chan delivery
	status atomic.Int32
}

func newReceiver(t *testing.T) *receiver {
	t.Helper()
	r := &receiver{got: make(chan delivery, 32)}
	r.status.Store(http.StatusOK)
	r.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		raw, _ := io.ReadAll(req.Body)
		d := delivery{headers: req.Header.Clone(), raw: raw}
		_ = json.Unmarshal(raw, &d.body)
		r.got <- d
		w.WriteHeader(int(r.status.Load()))
	}))
	t.Cleanup(r.srv.Close)
	return r
}

// next waits for a delivery, or fails.
func (r *receiver) next(t *testing.T) delivery {
	t.Helper()
	return r.nextWithin(t, 5*time.Second)
}

func (r *receiver) nextWithin(t *testing.T, wait time.Duration) delivery {
	t.Helper()
	select {
	case d := <-r.got:
		return d
	case <-time.After(wait):
		t.Fatal("no delivery arrived")
		return delivery{}
	}
}

// none asserts nothing arrives for a while.
func (r *receiver) none(t *testing.T) {
	t.Helper()
	select {
	case d := <-r.got:
		t.Fatalf("unexpected delivery: %s %s", d.headers.Get("Stoop-Event"), d.raw)
	case <-time.After(700 * time.Millisecond):
	}
}

// verify checks a delivery's signature against the secret the way the
// docs tell a receiver to.
func verify(t *testing.T, secret string, d delivery) {
	t.Helper()
	sig := d.headers.Get("Stoop-Signature")
	var ts, v1 string
	for _, part := range strings.Split(sig, ",") {
		k, v, _ := strings.Cut(part, "=")
		switch k {
		case "t":
			ts = v
		case "v1":
			v1 = v
		}
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(ts + "."))
	mac.Write(d.raw)
	if want := hex.EncodeToString(mac.Sum(nil)); want != v1 {
		t.Errorf("signature %q does not verify (want v1=%s)", sig, want)
	}
}

func (h *harness) outgoing(admin, spaceID, url string, events ...string) (id, secret string) {
	h.t.Helper()
	r := h.rpc(admin, "stoop.integrations.v1.IntegrationService/CreateOutgoing", map[string]any{
		"spaceId": spaceID, "name": "receiver", "url": url, "eventTypes": events,
	}).expect(h.t, "ok")
	return r.str("webhook.id"), r.str("secret")
}

func TestE2EOutgoingDeliveries(t *testing.T) {
	h := newHarness(t)
	casey := h.person("casey")
	ada := h.person("ada")
	stoop, general := h.space(casey, "The Stoop")
	h.join(ada, h.invite(casey, stoop))
	rcv := newReceiver(t)

	// A loopback receiver is refused until the operator allows private
	// targets; the switch is the only thing that changes.
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/CreateOutgoing", map[string]any{
		"spaceId": stoop, "name": "receiver", "url": rcv.srv.URL, "eventTypes": []string{"message.created"},
	}).expect(t, "failed_precondition", "egress policy")
	h.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{"webhooksAllowPrivateTargets": true}).expect(t, "ok")
	hookID, secret := h.outgoing(casey, stoop, rcv.srv.URL+"/hook?token=receiver-secret", "message.created", "member.joined", "channel.created")

	// A message lands as a signed, sequenced, self-contained envelope.
	h.send(casey, general, "first").expect(t, "ok")
	d := rcv.next(t)
	verify(t, secret, d)
	if d.headers.Get("Stoop-Event") != "message.created" || d.headers.Get("Stoop-Sequence") != "1" || d.headers.Get("Stoop-Attempt") != "1" ||
		!strings.HasPrefix(d.headers.Get("User-Agent"), "Stoop/") || d.headers.Get("Stoop-Delivery") == "" {
		t.Errorf("headers = %v", d.headers)
	}
	if d.body["type"] != "message.created" || d.body["space"].(map[string]any)["name"] != "The Stoop" || d.body["data"].(map[string]any)["content"] != "first" {
		t.Errorf("body = %s", d.raw)
	}
	h.send(casey, general, "second").expect(t, "ok")
	if d := rcv.next(t); d.headers.Get("Stoop-Sequence") != "2" {
		t.Errorf("second sequence = %s", d.headers.Get("Stoop-Sequence"))
	}

	// The Test button, a channel event, and a member event all use the
	// same envelope; a direct message never reaches a hook at all.
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/TestWebhook", map[string]any{"id": hookID}).expect(t, "ok")
	if d := rcv.next(t); d.headers.Get("Stoop-Event") != "webhook.test" {
		t.Errorf("test event = %s", d.headers.Get("Stoop-Event"))
	}
	h.rpc(casey, "stoop.chat.v1.ChatService/CreateChannel", map[string]any{"spaceId": stoop, "name": "alerts"}).expect(t, "ok")
	if d := rcv.next(t); d.headers.Get("Stoop-Event") != "channel.created" {
		t.Errorf("channel event = %s", d.headers.Get("Stoop-Event"))
	}
	dm := h.rpc(casey, "stoop.chat.v1.ChatService/OpenDirectMessage", map[string]any{"userIds": []string{h.userID(ada)}}).expect(t, "ok")
	h.send(casey, dm.str("directMessage.channel.id"), "private").expect(t, "ok")
	rcv.none(t)

	// Members see the receiver's host and never its path or the secret;
	// the admin sees the URL, and nobody sees the secret again.
	listed := h.rpc(ada, "stoop.integrations.v1.IntegrationService/ListWebhooks", map[string]any{"spaceId": stoop}).expect(t, "ok")
	if out := listed.list("outgoing"); len(out) != 1 || out[0].(map[string]any)["url"] != rcv.srv.URL {
		t.Errorf("member's view of the target = %v", out)
	}
	if strings.Contains(listed.raw, "receiver-secret") || strings.Contains(listed.raw, secret) {
		t.Error("a member's listing carried a secret")
	}
	admins := h.rpc(casey, "stoop.integrations.v1.IntegrationService/ListWebhooks", map[string]any{"spaceId": stoop}).expect(t, "ok")
	if !strings.Contains(admins.raw, "token=receiver-secret") || strings.Contains(admins.raw, secret) {
		t.Error("the admin's listing shows the URL and never the signing secret")
	}

	// A rotated secret signs the next delivery.
	rotated := h.rpc(casey, "stoop.integrations.v1.IntegrationService/RotateSecret", map[string]any{"id": hookID}).expect(t, "ok").str("secret")
	if rotated == "" || rotated == secret {
		t.Fatal("rotate returned no new secret")
	}
	h.send(casey, general, "third").expect(t, "ok")
	verify(t, rotated, rcv.next(t))

	// The operator's switch stops deliveries and the Test button alike.
	h.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{"webhooksOutgoing": false}).expect(t, "ok")
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/TestWebhook", map[string]any{"id": hookID}).expect(t, "unavailable")
	h.send(casey, general, "while off").expect(t, "ok")
	rcv.none(t)
	h.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{"webhooksOutgoing": true}).expect(t, "ok")

	// 410 Gone disables the hook with a reason; the failed delivery keeps
	// its body and can be sent again once the hook is back on.
	rcv.status.Store(http.StatusGone)
	h.send(casey, general, "gone").expect(t, "ok")
	rcv.next(t)
	var hook map[string]any
	for i := 0; i < 50 && hook == nil; i++ {
		for _, o := range h.rpc(casey, "stoop.integrations.v1.IntegrationService/ListWebhooks", map[string]any{"spaceId": stoop}).expect(t, "ok").list("outgoing") {
			if om := o.(map[string]any); om["enabled"] != true {
				hook = om
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	if hook == nil || !strings.Contains(hook["disabledReason"].(string), "410") {
		t.Fatalf("hook after a 410 = %v", hook)
	}
	var dead map[string]any
	for _, dl := range h.rpc(casey, "stoop.integrations.v1.IntegrationService/ListDeliveries", map[string]any{"webhookId": hookID}).expect(t, "ok").list("deliveries") {
		if dm := dl.(map[string]any); dm["statusCode"] == float64(410) {
			dead = dm
		}
	}
	if dead == nil {
		t.Fatal("the 410 delivery isn't in the log")
	}
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/RedeliverDelivery", map[string]any{"deliveryId": dead["id"]}).expect(t, "failed_precondition", "disabled")
	rcv.status.Store(http.StatusOK)
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/UpdateOutgoing", map[string]any{"id": hookID, "enabled": true}).expect(t, "ok")
	again := h.rpc(casey, "stoop.integrations.v1.IntegrationService/RedeliverDelivery", map[string]any{"deliveryId": dead["id"]}).expect(t, "ok")
	d = rcv.next(t)
	if d.headers.Get("Stoop-Delivery") != again.str("delivery.id") || d.body["data"].(map[string]any)["content"] != "gone" {
		t.Errorf("redelivery = %v %s", d.headers.Get("Stoop-Delivery"), d.raw)
	}
	// The receiver has it before the dispatcher has recorded the response,
	// and until then a redelivery is refused as still in progress instead.
	var recorded bool
	for i := 0; i < 50 && !recorded; i++ {
		for _, dl := range h.rpc(casey, "stoop.integrations.v1.IntegrationService/ListDeliveries", map[string]any{"webhookId": hookID}).expect(t, "ok").list("deliveries") {
			if dm := dl.(map[string]any); dm["id"] == again.str("delivery.id") && dm["statusCode"] == float64(200) {
				recorded = true
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !recorded {
		t.Fatal("the redelivery was never recorded as delivered")
	}
	// A delivered item's body is not kept, so it can't be sent twice.
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/RedeliverDelivery", map[string]any{"deliveryId": again.str("delivery.id")}).expect(t, "failed_precondition", "not kept")
}

// A receiver that keeps failing leaves the delivery retrying on the
// dispatcher, which the Background work panel counts as queued; deleting
// the hook discards what is queued and takes the log with it.
func TestE2EOutgoingRetryIsQueuedUntilTheHookIsDeleted(t *testing.T) {
	h := newHarness(t)
	casey := h.person("casey")
	stoop, general := h.space(casey, "The Stoop")
	rcv := newReceiver(t)
	rcv.status.Store(http.StatusInternalServerError)
	h.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{"webhooksAllowPrivateTargets": true}).expect(t, "ok")
	hookID, _ := h.outgoing(casey, stoop, rcv.srv.URL+"/down", "message.created")

	h.send(casey, general, "nobody home").expect(t, "ok")
	rcv.next(t)
	retrying := h.waitDelivery(casey, hookID, func(row map[string]any) bool { return row["attempts"] == float64(1) })
	if retrying == nil || retrying["finishedAt"] != nil || retrying["statusCode"] != float64(500) {
		t.Fatalf("the log while retrying = %v", retrying)
	}
	if got := h.waitQueued(casey, "1"); got != "1" {
		t.Fatalf("webhooks.queued = %q after a failed attempt, want 1", got)
	}

	h.rpc(casey, "stoop.integrations.v1.IntegrationService/DeleteWebhook", map[string]any{"id": hookID}).expect(t, "ok")
	if got := h.waitQueued(casey, "0"); got != "0" {
		t.Errorf("webhooks.queued = %q after the hook was deleted, want 0", got)
	}
	h.rpc(casey, "stoop.integrations.v1.IntegrationService/ListDeliveries", map[string]any{"webhookId": hookID}).expect(t, "not_found")
}

// waitDelivery polls the hook's log for up to five seconds for a row
// matching want; nil when none appears.
func (h *harness) waitDelivery(admin, hookID string, want func(row map[string]any) bool) map[string]any {
	h.t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(100 * time.Millisecond) {
		for _, entry := range h.rpc(admin, "stoop.integrations.v1.IntegrationService/ListDeliveries", map[string]any{"webhookId": hookID}).expect(h.t, "ok").list("deliveries") {
			if row := entry.(map[string]any); want(row) {
				return row
			}
		}
	}
	return nil
}

// webhooksQueued is ListJobs' count of deliveries waiting for the
// dispatcher, as protojson renders the int64: a string, left out at zero.
func (h *harness) webhooksQueued(admin string) string {
	h.t.Helper()
	got := h.rpc(admin, "stoop.instance.v1.InstanceService/ListJobs", map[string]any{}).expect(h.t, "ok").str("webhooks.queued")
	if got == "" {
		return "0"
	}
	return got
}

// waitQueued polls webhooksQueued until it reads want, for longer than
// the count's cache keeps a stale answer.
func (h *harness) waitQueued(admin, want string) string {
	h.t.Helper()
	got := ""
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); time.Sleep(250 * time.Millisecond) {
		if got = h.webhooksQueued(admin); got == want {
			return got
		}
	}
	return got
}

// A burst to a space with several hooks reaches every hook once per
// message, in message order, through the fan-out and the real dispatcher.
func TestE2EOutgoingBurstReachesEveryHookInOrder(t *testing.T) {
	h := newHarness(t)
	casey := h.person("casey")
	stoop, general := h.space(casey, "The Stoop")
	h.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{"webhooksAllowPrivateTargets": true}).expect(t, "ok")
	const hookCount, burst = 4, 30
	receivers := make([]*receiver, hookCount)
	for index := range receivers {
		receivers[index] = newReceiver(t)
		h.outgoing(casey, stoop, receivers[index].srv.URL, "message.created")
	}

	for index := range burst {
		h.send(casey, general, "burst "+strconv.Itoa(index)).expect(t, "ok")
	}
	for hookIndex, rcv := range receivers {
		for index := range burst {
			got := rcv.next(t)
			sequence, content := got.headers.Get("Stoop-Sequence"), got.body["data"].(map[string]any)["content"]
			if sequence != strconv.Itoa(index+1) || content != "burst "+strconv.Itoa(index) {
				t.Fatalf("hook %d delivery %d: sequence %s, content %v", hookIndex, index, sequence, content)
			}
		}
	}
	for _, rcv := range receivers {
		rcv.none(t)
	}
}

// A fan-out that fails part-way is rolled back whole, and the real
// dispatcher's retry delivers the event to every hook exactly once.
func TestE2EFailedFanOutIsRetriedWhole(t *testing.T) {
	databaseURL := dbtest.NewURL(t)
	h := newHarnessOn(t, databaseURL)
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	casey := h.person("casey")
	stoop, general := h.space(casey, "The Stoop")
	h.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{"webhooksAllowPrivateTargets": true}).expect(t, "ok")
	receivers := make([]*receiver, 3)
	var lastHook string
	for index := range receivers {
		receivers[index] = newReceiver(t)
		lastHook, _ = h.outgoing(casey, stoop, receivers[index].srv.URL, "message.created")
	}

	// The last hook's log row fails to insert on the first try only: a
	// sequence, unlike a table, keeps counting through the rollback.
	for _, statement := range []string{
		`CREATE SEQUENCE injected_failures`,
		`CREATE FUNCTION fail_first_insert() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			IF NEW.webhook_id::text = '` + lastHook + `' AND nextval('injected_failures') = 1 THEN
				RAISE EXCEPTION 'injected fan-out failure';
			END IF;
			RETURN NEW;
		END $$`,
		`CREATE TRIGGER fail_first_insert BEFORE INSERT ON webhook_deliveries FOR EACH ROW EXECUTE FUNCTION fail_first_insert()`,
	} {
		if _, err := pool.Exec(context.Background(), statement); err != nil {
			t.Fatal(err)
		}
	}

	h.send(casey, general, "all or nothing").expect(t, "ok")
	countRows := func(query string) int {
		var count int
		if err := pool.QueryRow(context.Background(), query).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}
	deadline := time.Now().Add(5 * time.Second)
	for countRows(`SELECT count(*) FROM jobs WHERE kind = 'fan_out_webhook_event' AND state = 'queued' AND attempt = 1`) == 0 {
		if time.Now().After(deadline) {
			t.Fatal("the fan-out's first attempt did not fail")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if rows := countRows(`SELECT count(*) FROM webhook_deliveries`); rows != 0 {
		t.Errorf("%d delivery rows left by the failed attempt", rows)
	}
	if queued := countRows(`SELECT count(*) FROM jobs WHERE kind = 'deliver_webhook'`); queued != 0 {
		t.Errorf("%d deliver_webhook jobs left by the failed attempt", queued)
	}

	for index, rcv := range receivers {
		got := rcv.nextWithin(t, 15*time.Second)
		if got.headers.Get("Stoop-Sequence") != "1" || got.body["data"].(map[string]any)["content"] != "all or nothing" {
			t.Errorf("hook %d: sequence %s, body %s", index, got.headers.Get("Stoop-Sequence"), got.raw)
		}
	}
	for _, rcv := range receivers {
		rcv.none(t)
	}
	if done := countRows(`SELECT count(*) FROM jobs WHERE kind = 'fan_out_webhook_event' AND state = 'succeeded' AND attempt = 2`); done != 1 {
		t.Errorf("fan-out jobs that succeeded on the retry: %d, want 1", done)
	}
}

// A hook that takes only message.mentioned hears a message that names its
// bot with a token, typed message.mentioned, and nothing else: not a
// message without the mention, the bot's handle as text, a token in
// code, or @channel. (A group can't include a bot, so a group mention
// never reaches one.)
func TestE2EOutgoingMentionTrigger(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	ada := site.person("ada")
	stoop, general := site.space(casey, "The Stoop")
	site.join(ada, site.invite(casey, stoop))
	rcv := newReceiver(t)
	site.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{"webhooksAllowPrivateTargets": true}).expect(t, "ok")
	helper, stranger := site.bot(casey, "helper"), site.bot(casey, "stranger")
	site.addBot(casey, helper, stoop)
	create := func(botID string) reply {
		return site.rpc(casey, "stoop.integrations.v1.IntegrationService/CreateOutgoing", map[string]any{
			"spaceId": stoop, "name": "receiver", "url": rcv.srv.URL, "eventTypes": []string{"message.mentioned"}, "mentionUserId": botID,
		})
	}

	// The trigger needs a bot of the space.
	for what, refusal := range map[string]reply{
		"no bot":                  create("").expect(t, "invalid_argument"),
		"a person":                create(site.userID(ada)).expect(t, "invalid_argument"),
		"a bot outside the space": create(stranger).expect(t, "failed_precondition", "isn't in this space"),
	} {
		if refusal.field() != "mention_user_id" {
			t.Errorf("%s: refused on %q, want mention_user_id", what, refusal.field())
		}
	}
	created := create(helper).expect(t, "ok")
	if created.str("webhook.mentionUserId") != helper {
		t.Fatalf("created hook = %s", created.raw)
	}
	listed := site.rpc(ada, "stoop.integrations.v1.IntegrationService/ListWebhooks", map[string]any{"spaceId": stoop}).expect(t, "ok")
	if out := listed.list("outgoing"); len(out) != 1 || out[0].(map[string]any)["mentionUserId"] != helper {
		t.Errorf("a member's view of the hook = %v", out)
	}

	// A person names the bot with a token: one delivery, typed
	// message.mentioned, carrying the message with its token.
	mention := "<@u:" + helper + ":helper>"
	site.send(ada, general, "hey "+mention+" what's on tonight?").expect(t, "ok")
	got := rcv.next(t)
	verify(t, created.str("secret"), got)
	if got.headers.Get("Stoop-Event") != "message.mentioned" || got.body["type"] != "message.mentioned" || got.headers.Get("Stoop-Sequence") != "1" {
		t.Errorf("mention delivery: %v %s", got.headers, got.raw)
	}
	if content := got.body["data"].(map[string]any)["content"]; content != "hey "+mention+" what's on tonight?" {
		t.Errorf("mention delivery content = %v", content)
	}

	// Everything else reaches the bot some other way, or not at all.
	site.rpc(casey, "stoop.chat.v1.ChatService/CreateGroup", map[string]any{
		"spaceId": stoop, "handle": "helpers", "name": "Helpers", "userIds": []string{helper},
	}).expect(t, "invalid_argument", "can't include bots")
	for _, quiet := range []struct{ what, token, content string }{
		{"no mention", ada, "what's on tonight?"},
		{"the handle as text", ada, "hey @helper what's on tonight?"},
		{"a token in code", ada, "write `" + mention + "` to ask"},
		{"@channel", casey, "@channel what's on tonight?"},
	} {
		sent := site.send(quiet.token, general, quiet.content).expect(t, "ok")
		if quiet.what == "@channel" && !slices.Contains(sent.list("message.mentionUserIds"), any(helper)) {
			t.Errorf("@channel did not reach the bot at all: %s", sent.raw)
		}
	}
	rcv.none(t)

	// @here tells only who is online, which a bot never is: the token
	// beside it still counts, and @here alone still does not.
	here := site.send(casey, general, "@here "+mention+" status?").expect(t, "ok")
	if slices.Contains(here.list("message.mentionUserIds"), any(helper)) || !strings.Contains(here.str("message.content"), mention) {
		t.Errorf("@here beside a token: want the token kept and the bot not listed as told: %s", here.raw)
	}
	if got := rcv.next(t); got.headers.Get("Stoop-Event") != "message.mentioned" {
		t.Errorf("a mention beside @here arrived as %s", got.headers.Get("Stoop-Event"))
	}
	site.send(casey, general, "@here status?").expect(t, "ok")
	rcv.none(t)

	// A deactivated bot keeps its place in the space, and its trigger
	// stops firing.
	site.rpc(casey, "stoop.integrations.v1.IntegrationService/DeactivateBot", map[string]any{"id": helper}).expect(t, "ok")
	site.send(ada, general, mention+" are you there?").expect(t, "ok")
	rcv.none(t)

	// A hook that also takes message.created gets the mention once, as
	// message.created.
	site.rpc(casey, "stoop.integrations.v1.IntegrationService/UpdateOutgoing", map[string]any{
		"id": created.str("webhook.id"), "eventTypes": []string{"message.created", "message.mentioned"}, "setEventTypes": true,
	}).expect(t, "ok")
	site.send(ada, general, mention+" still there?").expect(t, "ok")
	if got := rcv.next(t); got.headers.Get("Stoop-Event") != "message.created" {
		t.Errorf("with both ticked the mention arrived as %s", got.headers.Get("Stoop-Event"))
	}
	rcv.none(t)
}

// Integrations are the instance admins': a space owner, a member and an
// admin's token without instance.integrations.manage are refused, the
// server-wide webhook list included; a space's list is its members'.
func TestE2EIntegrationsAreTheInstanceAdmins(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	ada := site.person("ada")
	stoop, _ := site.space(casey, "The Stoop")
	site.join(ada, site.invite(casey, stoop))
	// ada owns a space of her own: made by the admin, then handed over.
	adas, _ := site.space(casey, "Ada's")
	site.join(ada, site.invite(casey, adas))
	site.rpc(casey, "stoop.chat.v1.ChatService/TransferOwnership", map[string]any{"spaceId": adas, "userId": site.userID(ada)}).expect(t, "ok")

	// A space owner is not enough.
	site.rpc(ada, integrationService+"CreateBot", map[string]any{"username": "mine", "displayName": "Mine"}).expect(t, "permission_denied")
	site.rpc(ada, integrationService+"ListBots", map[string]any{}).expect(t, "permission_denied")
	site.rpc(ada, integrationService+"ListWebhooks", map[string]any{}).expect(t, "permission_denied")
	// Nor is an admin on a token that wasn't granted it.
	site.rpc(site.pat(casey, "space.read", "messages.read"), integrationService+"ListBots", map[string]any{}).expect(t, "permission_denied", "isn't allowed")

	// A space's list is for its members.
	site.rpc(ada, integrationService+"ListWebhooks", map[string]any{"spaceId": stoop}).expect(t, "ok")
	site.rpc(ada, integrationService+"ListWebhooks", map[string]any{"spaceId": adas}).expect(t, "ok")
	stranger := site.person("bea")
	site.rpc(stranger, integrationService+"ListWebhooks", map[string]any{"spaceId": stoop}).expect(t, "permission_denied", "not a member")
}
