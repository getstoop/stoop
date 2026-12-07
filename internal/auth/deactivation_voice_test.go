package auth_test

import (
	"context"
	"testing"

	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

type voiceSpy struct{ evicted []string }

func (v *voiceSpy) EvictFromVoice(_ context.Context, userID string) {
	v.evicted = append(v.evicted, userID)
}

// Deactivating puts the person out of their calls; reactivating asks
// nothing of the SFU.
func TestDeactivationEvictsFromVoice(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	spy := &voiceSpy{}
	svc.UseVoiceEviction(spy)
	signIn(t, svc, "casey", "correct horse battery") // the admin, so ada can be deactivated
	signedIn, _ := signIn(t, svc, "ada", "correct horse battery")
	ada, _ := authctx.From(signedIn)
	ctx := context.Background()

	if _, err := svc.SetAccountActive(ctx, ada.UserID, false); err != nil {
		t.Fatal(err)
	}
	if len(spy.evicted) != 1 || spy.evicted[0] != ada.UserID {
		t.Fatalf("evicted %v, want [%s]", spy.evicted, ada.UserID)
	}
	if _, err := svc.SetAccountActive(ctx, ada.UserID, true); err != nil {
		t.Fatal(err)
	}
	if len(spy.evicted) != 1 {
		t.Errorf("reactivation evicted again: %v", spy.evicted)
	}
}

// A report's deactivation (EnsureDeactivated, behind chat's
// AccountDeactivator port) evicts as the Accounts page does, and again
// on a retry for an account deactivated already; a refusal evicts no
// one.
func TestReportDeactivationEvictsFromVoice(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	spy := &voiceSpy{}
	svc.UseVoiceEviction(spy)
	signedInCasey, _ := signIn(t, svc, "casey", "correct horse battery")
	casey, _ := authctx.From(signedInCasey)
	signedIn, _ := signIn(t, svc, "ada", "correct horse battery")
	ada, _ := authctx.From(signedIn)
	ctx := context.Background()

	for attempt := 1; attempt <= 2; attempt++ {
		if err := svc.EnsureDeactivated(ctx, ada.UserID); err != nil {
			t.Fatal(err)
		}
		if len(spy.evicted) != attempt || spy.evicted[attempt-1] != ada.UserID {
			t.Fatalf("after attempt %d evicted %v", attempt, spy.evicted)
		}
	}
	if err := svc.EnsureDeactivated(ctx, casey.UserID); err == nil {
		t.Fatal("deactivated the owner")
	}
	if len(spy.evicted) != 2 {
		t.Errorf("a refused deactivation evicted: %v", spy.evicted)
	}
}
