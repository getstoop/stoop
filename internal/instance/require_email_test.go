package instance_test

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"

	commonv1 "github.com/getstoop/stoop/gen/stoop/common/v1"
	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/instance"
)

// Turning on a required email address is refused, on its own field,
// until the server can send the link to confirm one; then it saves and
// reads back on the status call. Saving it on while it is already on
// always succeeds, and turning it off is always allowed.
func TestRequireEmailSetting(t *testing.T) {
	svc := instance.New(dbtest.New(t), newFakeUsers(instance.UserSummary{ID: "a1", Username: "ada", Role: authctx.RoleAdmin}))
	admin := as("a1", authctx.RoleAdmin)
	ctx := context.Background()
	update := func(on bool) (*instancev1.GetInstanceStatusResponse, error) {
		resp, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{RequireEmail: &on}))
		if err != nil {
			return nil, err
		}
		return resp.Msg.Status, nil
	}
	refusedOnField := func(what string, err error) {
		t.Helper()
		var cerr *connect.Error
		if !errors.As(err, &cerr) || cerr.Code() != connect.CodeFailedPrecondition {
			t.Fatalf("%s: turning it on = %v, want failed_precondition", what, err)
		}
		for _, detail := range cerr.Details() {
			if violation, _ := detail.Value(); violation != nil {
				if v, ok := violation.(*commonv1.FieldViolation); ok && v.Field == "require_email" {
					return
				}
			}
		}
		t.Fatalf("%s: the refusal names no require_email field: %v", what, err)
	}

	if on, err := svc.RequireEmail(ctx); err != nil || on {
		t.Fatalf("default = %v, %v; want off", on, err)
	}
	_, err := update(true)
	refusedOnField("email off", err)

	if err := svc.SaveEmail(ctx, &instancev1.SmtpSettings{Enabled: true, Host: "smtp.example.net", FromAddress: "stoop@example.net"}); err != nil {
		t.Fatal(err)
	}
	_, err = update(true)
	refusedOnField("no public URL", err)

	public := "https://chat.example.com"
	if _, err := svc.UpdateReachability(admin, connect.NewRequest(&instancev1.UpdateReachabilityRequest{PublicUrl: &public})); err != nil {
		t.Fatal(err)
	}
	status, err := update(true)
	if err != nil {
		t.Fatalf("turning it on with email and a public URL: %v", err)
	}
	if !status.RequireEmail {
		t.Error("the save's status says it is off")
	}
	read, err := svc.GetInstanceStatus(ctx, connect.NewRequest(&instancev1.GetInstanceStatusRequest{}))
	if err != nil || !read.Msg.RequireEmail {
		t.Fatalf("status after the save = %v, %v; want on", read.Msg.GetRequireEmail(), err)
	}

	// Email off since: saving it on again, as a save of the whole page
	// does, still succeeds; it is not a change.
	if err := svc.SaveEmail(ctx, &instancev1.SmtpSettings{Host: "smtp.example.net", FromAddress: "stoop@example.net"}); err != nil {
		t.Fatal(err)
	}
	if status, err := update(true); err != nil || !status.RequireEmail {
		t.Fatalf("saving it on again with email off = %v, %v; want it kept on", status.GetRequireEmail(), err)
	}

	// Off is allowed whatever email's state, and a member can't touch it.
	if status, err := update(false); err != nil || status.RequireEmail {
		t.Fatalf("turning it off = %v, %v", status.GetRequireEmail(), err)
	}
	_, err = update(true)
	refusedOnField("on again from off, email off", err)
	on := true
	if _, err := svc.UpdateSettings(as("m1", authctx.RoleMember), connect.NewRequest(&instancev1.UpdateSettingsRequest{RequireEmail: &on})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("a member turning it on = %v, want permission_denied", err)
	}
}
