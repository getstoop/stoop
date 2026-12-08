package app_test

import (
	"context"
	"slices"
	"testing"
	"time"
)

// The start job runs on its schedule: an event whose start has come gets
// a line in its channel by its creator, naming the people going, and
// each of them a mention previewed as the start.
func TestE2EEventStartIsDeliveredByTheJob(t *testing.T) {
	site, pool := remindersHarness(t)
	ctx := context.Background()
	casey := site.person("casey")
	ada := site.person("ada")
	bea := site.person("bea")
	spaceID, general := site.space(casey, "The Stoop")
	code := site.invite(casey, spaceID)
	site.join(ada, code)
	site.join(bea, code)

	row := jobRow(site.rpc(casey, diagnostics+"ListJobs", map[string]any{}).expect(t, "ok"), "deliver_event_starts")
	if row == nil || row["interval"] != "30s" {
		t.Fatalf("deliver_event_starts = %v, want it scheduled every 30 seconds", row)
	}

	starts := time.Now().Add(2 * time.Hour).UTC()
	card := site.rpc(ada, chatService+"CreateEvent", map[string]any{
		"channelId": general, "title": "Movie night", "place": map[string]any{"address": "12 Porch Lane"},
		"startsAt": starts.Format(time.RFC3339), "endsAt": starts.Add(3 * time.Hour).Format(time.RFC3339),
	}).expect(t, "ok").str("message.id")
	site.rpc(bea, chatService+"SetEventResponse", map[string]any{"messageId": card, "response": "EVENT_RESPONSE_GOING"}).expect(t, "ok")

	// Only the clock is moved: the event's start, its end with it, and
	// the job's next run. The statement is the browser specs' too
	// (eventStartComes in web/e2e-pw/lib.ts).
	if _, err := pool.Exec(ctx, `UPDATE scheduled_events
		SET ends_at = ends_at - (starts_at - (date_trunc('minute', now()) - interval '1 minute')),
		    starts_at = date_trunc('minute', now()) - interval '1 minute'
		WHERE started_at IS NULL AND cancelled_at IS NULL`); err != nil {
		t.Fatal(err)
	}
	var length time.Duration
	if err := pool.QueryRow(ctx, `SELECT ends_at - starts_at FROM scheduled_events`).Scan(&length); err != nil || length != 3*time.Hour {
		t.Fatalf("the moved event lasts %s, %v; want its three hours kept", length, err)
	}
	if _, err := pool.Exec(ctx, `UPDATE job_schedules SET next_due = now() WHERE kind = 'deliver_event_starts'`); err != nil {
		t.Fatal(err)
	}
	ran := site.awaitJobOutcome(casey, "deliver_event_starts", "JOB_OUTCOME_SUCCEEDED", 15*time.Second)
	if counters, _ := ran["counters"].(map[string]any); counters["event_starts_delivered"] != "1" || counters["event_starts_skipped"] != "0" {
		t.Errorf("the run's counters = %v, want one delivered", counters)
	}

	rows := site.messages(casey, general)
	if len(rows) != 2 {
		t.Fatalf("the channel holds %v, want the card and its start line", rows)
	}
	var posted map[string]any
	for _, candidate := range rows {
		if event, _ := candidate["event"].(map[string]any); event["eventStarted"] != nil {
			posted = candidate
		}
	}
	author, _ := posted["author"].(map[string]any)
	if posted == nil || author["id"] != site.userID(ada) || posted["quiet"] != nil {
		t.Fatalf("the rows = %v, want a start line by ada, not quiet", rows)
	}
	// The line carries the event's times as they stood, for Join.
	var startsAt, endsAt time.Time
	if err := pool.QueryRow(ctx, `SELECT starts_at, ends_at FROM scheduled_events`).Scan(&startsAt, &endsAt); err != nil {
		t.Fatal(err)
	}
	event, _ := posted["event"].(map[string]any)
	started, _ := event["eventStarted"].(map[string]any)
	startText, _ := started["startsAt"].(string)
	endText, _ := started["endsAt"].(string)
	lineStarts, _ := time.Parse(time.RFC3339, startText)
	lineEnds, _ := time.Parse(time.RFC3339, endText)
	if !lineStarts.Equal(startsAt) || !lineEnds.Equal(endsAt) {
		t.Errorf("the line's times = %q to %q, want %v to %v", startText, endText, startsAt, endsAt)
	}
	mentioned, _ := posted["mentionUserIds"].([]any)
	if len(mentioned) != 2 || !slices.Contains(mentioned, any(site.userID(ada))) || !slices.Contains(mentioned, any(site.userID(bea))) {
		t.Errorf("the line names %v, want ada and bea", posted["mentionUserIds"])
	}
	for name, person := range map[string]string{"the creator": ada, "someone going": bea} {
		items := site.rpc(person, chatService+"ListActivity", map[string]any{}).expect(t, "ok").list("items")
		if len(items) != 1 {
			t.Fatalf("%s: activity = %v, want one item", name, items)
		}
		if item, _ := items[0].(map[string]any); item["kind"] != "ACTIVITY_KIND_MENTION" || item["preview"] != "Event starting: Movie night" {
			t.Errorf("%s: activity = %v, want a mention previewing the start", name, item)
		}
	}
	if items := site.rpc(casey, chatService+"ListActivity", map[string]any{}).expect(t, "ok").list("items"); len(items) != 0 {
		t.Errorf("someone who did not answer has activity: %v", items)
	}
}
