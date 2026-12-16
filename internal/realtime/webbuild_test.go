package realtime_test

import (
	"testing"
	"time"

	"github.com/getstoop/stoop/internal/realtime"
)

// Ready names the web build the server embeds, so a page loaded from an
// older server can see it is out of date.
func TestReadyCarriesWebBuild(t *testing.T) {
	_, _, srv := newTestGateway(t, fakeMembers{"alice": {"s1"}}, fakeVoiceChannels{},
		func(g *realtime.Gateway) { g.SetWebBuild("build-2") })

	ready := dial(t, srv, "alice").next(time.Second).GetReady()
	if ready == nil || ready.WebBuild != "build-2" {
		t.Fatalf("ready = %+v, want web_build build-2", ready)
	}
}
