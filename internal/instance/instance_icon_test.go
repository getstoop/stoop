package instance_test

import (
	"context"
	"sync"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/instance"
)

// The icon is a pointer the files module moves: each move answers with
// the id it replaced, and the status publishes the one in force.
func TestInstanceIcon(t *testing.T) {
	svc := instance.New(dbtest.New(t), newFakeUsers())
	ctx := context.Background()
	// published is what a visitor with no session reads.
	published := func() string {
		t.Helper()
		res, err := svc.GetInstanceStatus(ctx, connect.NewRequest(&instancev1.GetInstanceStatusRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.InstanceIconFileId
	}

	// Nothing seeds one.
	if err := svc.Seed(ctx, instance.Defaults{}); err != nil {
		t.Fatal(err)
	}
	if got := published(); got != "" {
		t.Errorf("unset icon = %q, want empty", got)
	}

	const first, second = "0199b0c4-1d2e-7f3a-8b4c-5d6e7f8a9b0c", "0199b0c4-1d2e-7f3a-8b4c-5d6e7f8a9b0d"
	for _, step := range []struct {
		name, set, previous string
	}{
		{"the first icon", first, ""},
		{"a replacement", second, first},
		{"removing it", "", second},
		{"removing none", "", ""},
	} {
		previous, err := svc.SetInstanceIcon(ctx, step.set)
		if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		if previous != step.previous {
			t.Errorf("%s replaced %q, want %q", step.name, previous, step.previous)
		}
		if got := published(); got != step.set {
			t.Errorf("after %s the status carries %q, want %q", step.name, got, step.set)
		}
		if got, _ := svc.InstanceIcon(ctx); got != step.set {
			t.Errorf("after %s InstanceIcon = %q, want %q", step.name, got, step.set)
		}
	}
}

// Moves made at once on a server that never had an icon still take turns:
// every id but the one left in force is handed back to exactly one caller,
// which is what lets files delete each replaced file.
func TestInstanceIconConcurrentFirstSets(t *testing.T) {
	svc := instance.New(dbtest.New(t), newFakeUsers())
	ctx := context.Background()
	const callers = 8
	ids := make([]string, callers)
	replaced := make([]string, callers)
	failures := make([]error, callers)
	var group sync.WaitGroup
	for index := range ids {
		ids[index] = uuid.NewString()
		group.Add(1)
		go func() {
			defer group.Done()
			replaced[index], failures[index] = svc.SetInstanceIcon(ctx, ids[index])
		}()
	}
	group.Wait()
	for _, err := range failures {
		if err != nil {
			t.Fatal(err)
		}
	}
	inForce, err := svc.InstanceIcon(ctx)
	if err != nil {
		t.Fatal(err)
	}
	handedBack := map[string]int{}
	for _, previous := range replaced {
		handedBack[previous]++
	}
	if handedBack[""] != 1 {
		t.Errorf("%d callers were told they replaced nothing, want the first only", handedBack[""])
	}
	for _, id := range ids {
		want := 1
		if id == inForce {
			want = 0
		}
		if handedBack[id] != want {
			t.Errorf("id %s was handed back %d times, want %d", id, handedBack[id], want)
		}
	}
}
