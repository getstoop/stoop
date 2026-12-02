package realtime

import (
	"testing"
	"time"
)

// Closing one of two sockets leaves the session connected.
func TestSessionsCountSockets(t *testing.T) {
	reg := newSessions()
	reg.open("ada", "a")
	reg.open("ada", "a")
	reg.close("a")
	if !reg.connected("a") {
		t.Fatal("one close dropped a session with another socket open")
	}
	reg.close("a")
	if reg.connected("a") {
		t.Fatal("still connected after every socket closed")
	}
	reg.open("ada", "")
	if reg.connected("") {
		t.Fatal("an empty id is connected")
	}
}

// Only another connected session of the same person that reported use
// inside the window counts.
func TestActiveElsewhere(t *testing.T) {
	const window = 5 * time.Minute
	clock := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	reg := newSessions()
	reg.now = func() time.Time { return clock }
	reg.open("ada", "laptop")
	reg.open("ada", "phone")
	reg.open("bea", "bea-laptop")

	if reg.activeElsewhere("ada", "phone", window) {
		t.Fatal("active with sockets open but nothing reported")
	}
	reg.markActive("bea-laptop")
	if reg.activeElsewhere("ada", "phone", window) {
		t.Fatal("another person's use counted")
	}
	reg.markActive("phone")
	if reg.activeElsewhere("ada", "phone", window) {
		t.Fatal("the excepted session's own use counted")
	}
	if !reg.activeElsewhere("ada", "laptop", window) {
		t.Fatal("the phone's use does not count for the laptop")
	}
	if !reg.activeElsewhere("ada", "", window) {
		t.Fatal("with no session excepted, the phone's use does not count")
	}

	clock = clock.Add(window)
	if !reg.activeElsewhere("ada", "laptop", window) {
		t.Fatal("a report exactly the window old does not count")
	}
	clock = clock.Add(time.Second)
	if reg.activeElsewhere("ada", "laptop", window) {
		t.Fatal("a report older than the window counted")
	}

	// A later report moves the stamp.
	reg.markActive("phone")
	if !reg.activeElsewhere("ada", "laptop", window) {
		t.Fatal("a fresh report does not count")
	}
}

// The report goes with the session's last socket, and a session that
// opens again starts with none.
func TestActiveForgottenWhenLastSocketCloses(t *testing.T) {
	const window = 5 * time.Minute
	reg := newSessions()
	reg.open("ada", "laptop")
	reg.open("ada", "laptop")
	reg.markActive("laptop")
	reg.close("laptop")
	if !reg.activeElsewhere("ada", "phone", window) {
		t.Fatal("one of two sockets closing dropped the report")
	}
	reg.close("laptop")
	if reg.activeElsewhere("ada", "phone", window) {
		t.Fatal("still active after the last socket closed")
	}
	reg.open("ada", "laptop")
	if reg.activeElsewhere("ada", "phone", window) {
		t.Fatal("a reopened session kept its old report")
	}
	reg.close("laptop")
	if len(reg.conns) != 0 || len(reg.people) != 0 {
		t.Fatalf("entries left behind: %d sessions, %d people", len(reg.conns), len(reg.people))
	}

	// A report for a session with no socket is not kept.
	reg.markActive("laptop")
	if reg.activeElsewhere("ada", "phone", window) || len(reg.conns) != 0 {
		t.Fatal("a session with no socket was marked active")
	}
}
