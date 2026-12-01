package instance_test

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/instance"
)

func TestInstanceDescription(t *testing.T) {
	svc := instance.New(dbtest.New(t), newFakeUsers())
	admin := as("a", authctx.RoleAdmin)
	ctx := context.Background()
	save := func(who context.Context, description string) error {
		_, err := svc.UpdateSettings(who, connect.NewRequest(&instancev1.UpdateSettingsRequest{InstanceDescription: &description}))
		return err
	}
	// published is what a visitor with no session reads.
	published := func() string {
		t.Helper()
		res, err := svc.GetInstanceStatus(ctx, connect.NewRequest(&instancev1.GetInstanceStatusRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.InstanceDescription
	}

	// Nothing seeds one.
	if err := svc.Seed(ctx, instance.Defaults{}); err != nil {
		t.Fatal(err)
	}
	if got := published(); got != "" {
		t.Errorf("unset description = %q, want empty", got)
	}

	// Saved trimmed and on one line.
	if err := save(admin, "  A porch for\r\n the  whole\tblock \n"); err != nil {
		t.Fatal(err)
	}
	const tidy = "A porch for the whole block"
	if got := published(); got != tidy {
		t.Errorf("description = %q, want %q", got, tidy)
	}
	if got, _ := svc.InstanceDescription(ctx); got != tidy {
		t.Errorf("InstanceDescription = %q, want %q", got, tidy)
	}

	// A member can't set it.
	if err := save(as("m", authctx.RoleMember), "Mine now"); code(err) != connect.CodePermissionDenied {
		t.Errorf("member save: %v", err)
	}

	// A save that leaves the field out keeps it.
	name := "The Bramblewood"
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{InstanceName: &name})); err != nil {
		t.Fatal(err)
	}
	if got := published(); got != tidy {
		t.Errorf("after an unrelated save, description = %q, want %q", got, tidy)
	}

	// The limit is 160 characters, not bytes, counted after trimming.
	longest := strings.Repeat("é", 159) + "🏠"
	if err := save(admin, " "+longest+" "); err != nil {
		t.Errorf("160 multi-byte characters: %v", err)
	}
	if got := published(); got != longest {
		t.Errorf("160-character description came back as %d bytes, want %d", len(got), len(longest))
	}
	if err := save(admin, longest+"é"); code(err) != connect.CodeInvalidArgument {
		t.Errorf("161 characters: %v", err)
	}
	if got := published(); got != longest {
		t.Error("a refused description replaced the saved one")
	}

	// Characters that break a line of text, or show nothing, are refused.
	for _, refused := range []struct{ name, description string }{
		{"a NUL", "a\x00b"},
		{"an escape", "a\x1b[31mb"},
		{"a direction override", "a\u202eb"},
		{"a direction isolate", "a\u2066b"},
		{"only zero-width characters", "\u200b\u200d\ufeff"},
	} {
		if err := save(admin, refused.description); code(err) != connect.CodeInvalidArgument {
			t.Errorf("%s: %v", refused.name, err)
		}
		if got := published(); got != longest {
			t.Errorf("%s replaced the saved description with %q", refused.name, got)
		}
	}

	// Empty, or only whitespace, clears it.
	if err := save(admin, " \n "); err != nil {
		t.Fatal(err)
	}
	if got := published(); got != "" {
		t.Errorf("cleared description = %q, want empty", got)
	}
}
