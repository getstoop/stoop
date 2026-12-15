package realtime

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"

	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/events"
)

// pingsWithin opens a socket on path and counts the Ping events it is
// sent within the window, after Ready.
func pingsWithin(t *testing.T, srv *httptest.Server, path string, window time.Duration) int {
	t.Helper()
	conn, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(srv.URL, "http")+path, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer x"}}})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.CloseNow() }()
	if _, _, err := conn.Read(context.Background()); err != nil { // Ready
		t.Fatal(err)
	}
	// Reads on a goroutine: a Read cut short by its context closes the
	// socket.
	pings := make(chan struct{}, 64)
	go func() {
		for {
			_, data, err := conn.Read(context.Background())
			if err != nil {
				return
			}
			ev := &realtimev1.ServerEvent{}
			if proto.Unmarshal(data, ev) == nil && ev.GetPing() != nil {
				pings <- struct{}{}
			}
		}
	}()
	time.Sleep(window)
	return len(pings)
}

// Ping events come on a timer of their own, without the session check the
// control ping makes, and a mobile app's socket has its own interval.
func TestPingEventsComeOnTheirOwnTimer(t *testing.T) {
	for _, tc := range []struct {
		name             string
		ordinary, mobile time.Duration
		path             string
		wantPings        bool
	}{
		{"ordinary socket", 40 * time.Millisecond, time.Hour, "/ws", true},
		{"ordinary socket, mobile interval", time.Hour, 40 * time.Millisecond, "/ws", false},
		{"mobile socket", time.Hour, 40 * time.Millisecond, "/ws?client=mobile", true},
		{"mobile socket, ordinary interval", 40 * time.Millisecond, time.Hour, "/ws?client=mobile", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			verifier := &flippingVerifier{}
			gw := NewGateway(events.NewInProcBus(), verifier, noMembers{}, noChannels{}, []string{"*"}, slog.Default())
			gw.eventPingInterval = tc.ordinary
			gw.mobileEventPingInterval = tc.mobile
			srv := httptest.NewServer(gw)
			defer srv.Close()

			got := pingsWithin(t, srv, tc.path, 300*time.Millisecond)
			if tc.wantPings && got < 2 {
				t.Errorf("%d Ping events in 300ms at a 40ms interval, want several", got)
			}
			if !tc.wantPings && got != 0 {
				t.Errorf("%d Ping events on the other kind of socket's interval, want none", got)
			}
			// Only the upgrade was verified: the control ping, every 30s,
			// is the one that checks the session again.
			if checks := verifier.checks.Load(); checks != 1 {
				t.Errorf("session verified %d times, want only at the upgrade", checks)
			}
		})
	}
}
