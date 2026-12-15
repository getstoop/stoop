package auth_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

func profileLastActive(t *testing.T, ctx context.Context, svc *auth.Service, userID string) *time.Time {
	t.Helper()
	res, err := svc.GetUserProfile(ctx, connect.NewRequest(&authv1.GetUserProfileRequest{UserId: userID}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Profile.LastActiveAt == nil {
		return nil
	}
	at := res.Msg.Profile.LastActiveAt.AsTime()
	return &at
}

func TestLastActive(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	svc.UseTokenPolicy(&tokenSetting{v: auth.TokensEveryone})
	bg := context.Background()
	adaCtx, _ := signIn(t, svc, "ada", "correct horse battery")
	beaCtx, _ := signIn(t, svc, "bea", "correct horse battery")
	adaID := authctx.UserID(adaCtx)

	// signIn's first use of the session stamps the person.
	if got := profileLastActive(t, beaCtx, svc, adaID); got == nil || time.Since(*got) > time.Minute {
		t.Fatalf("last active after a session's use = %v", got)
	}

	// A personal token's use is recorded on the token, not the person.
	made, err := svc.CreatePersonalToken(adaCtx, connect.NewRequest(&authv1.CreatePersonalTokenRequest{
		Name: "backup script", Permissions: readOnly, ExpiresInDays: 30,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(bg, `UPDATE users SET last_active_at = NULL WHERE id = $1`, adaID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.VerifyToken(bg, made.Msg.Secret); err != nil {
		t.Fatal(err)
	}
	var tokenUsed *time.Time
	if err := pool.QueryRow(bg, `SELECT last_used_at FROM credentials WHERE id = $1`, made.Msg.Token.Id).Scan(&tokenUsed); err != nil {
		t.Fatal(err)
	}
	if tokenUsed == nil {
		t.Fatal("the token's use was not recorded")
	}
	if got := profileLastActive(t, beaCtx, svc, adaID); got != nil {
		t.Errorf("a personal token's use stamped the person: %v", got)
	}

	// Deleting the account clears it.
	cydCtx, _ := signIn(t, svc, "cyd", "correct horse battery")
	cydID := authctx.UserID(cydCtx)
	if _, err := svc.DeleteAccount(cydCtx, connect.NewRequest(&authv1.DeleteAccountRequest{})); err != nil {
		t.Fatal(err)
	}
	if got := profileLastActive(t, beaCtx, svc, cydID); got != nil {
		t.Errorf("a deleted account shows last active %v", got)
	}
}
