package auth_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

type voiceSpy struct {
	evicted, evictedFromSpace []string
	// onEvict, when set, runs at each eviction.
	onEvict func()
}

func (v *voiceSpy) EvictFromVoice(_ context.Context, userID string) {
	v.evicted = append(v.evicted, userID)
	if v.onEvict != nil {
		v.onEvict()
	}
}

func (v *voiceSpy) EvictFromSpaceVoice(_ context.Context, spaceID, userID string) {
	v.evictedFromSpace = append(v.evictedFromSpace, spaceID+"/"+userID)
}

// Revoking a bot token puts the bot out of voice in the token's space, and
// nowhere else.
func TestRevokingABotTokenEvictsFromItsSpacesVoice(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	spy := &voiceSpy{}
	svc.UseVoiceEviction(spy)
	casey, _ := signIn(t, svc, "casey", "correct horse battery")
	ctx := context.Background()
	bot, err := svc.CreateBot(ctx, "uptime", "Uptime", authctx.UserID(casey))
	if err != nil {
		t.Fatal(err)
	}
	spaceID := uuid.NewString()
	if _, err := pool.Exec(ctx, `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Porch', $2)`, spaceID, authctx.UserID(casey)); err != nil {
		t.Fatal(err)
	}
	var joined time.Time
	if err := pool.QueryRow(ctx, `INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, 'bot', 'bot') RETURNING joined_at`,
		spaceID, bot.ID).Scan(&joined); err != nil {
		t.Fatal(err)
	}
	token, _, err := svc.MintCredential(ctx, auth.MintBotCredential{HolderID: bot.ID,
		Name: "voice", Grants: []authctx.Action{authctx.VoiceJoin}, SpaceID: spaceID, MemberSince: joined})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.RevokeCredential(ctx, token.ID); err != nil {
		t.Fatal(err)
	}
	if len(spy.evicted) != 0 || len(spy.evictedFromSpace) != 1 || spy.evictedFromSpace[0] != spaceID+"/"+bot.ID {
		t.Errorf("evicted everywhere %v, from a space %v", spy.evicted, spy.evictedFromSpace)
	}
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
