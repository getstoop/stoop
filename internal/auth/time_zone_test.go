package auth_test

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

func reportZone(ctx context.Context, svc *auth.Service, name string) error {
	_, err := svc.ReportTimeZone(ctx, connect.NewRequest(&authv1.ReportTimeZoneRequest{TimeZone: name}))
	return err
}

func profileZone(t *testing.T, ctx context.Context, svc *auth.Service, userID string) string {
	t.Helper()
	res, err := svc.GetUserProfile(ctx, connect.NewRequest(&authv1.GetUserProfileRequest{UserId: userID}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Profile.TimeZone
}

func TestReportTimeZone(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	adaCtx, _ := signIn(t, svc, "ada", "correct horse battery")
	beaCtx, _ := signIn(t, svc, "bea", "correct horse battery")
	adaID := authctx.UserID(adaCtx)

	// Nothing reported yet: no zone, and the switch starts on.
	if got := profileZone(t, beaCtx, svc, adaID); got != "" {
		t.Errorf("zone before any report = %q", got)
	}
	me, err := svc.GetMe(adaCtx, connect.NewRequest(&authv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if !me.Msg.User.ShowLocalTime {
		t.Error("show_local_time defaults off")
	}

	if err := reportZone(adaCtx, svc, "Europe/Lisbon"); err != nil {
		t.Fatal(err)
	}
	if got := profileZone(t, beaCtx, svc, adaID); got != "Europe/Lisbon" {
		t.Errorf("zone after report = %q", got)
	}

	// The same zone again writes nothing: the row version stays put.
	rowVersion := func() string {
		var xmin string
		if err := pool.QueryRow(context.Background(),
			`SELECT xmin::text FROM users WHERE id = $1`, adaID).Scan(&xmin); err != nil {
			t.Fatal(err)
		}
		return xmin
	}
	before := rowVersion()
	if err := reportZone(adaCtx, svc, "Europe/Lisbon"); err != nil {
		t.Fatal(err)
	}
	if after := rowVersion(); after != before {
		t.Errorf("unchanged zone wrote the row (xmin %s → %s)", before, after)
	}

	// The latest report from any device wins.
	if err := reportZone(adaCtx, svc, "America/New_York"); err != nil {
		t.Fatal(err)
	}
	if got := profileZone(t, beaCtx, svc, adaID); got != "America/New_York" {
		t.Errorf("zone after second report = %q", got)
	}

	for _, bad := range []string{"", "Local", "Mars/Olympus", strings.Repeat("A", 65)} {
		if err := reportZone(adaCtx, svc, bad); codeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("zone %q: want invalid_argument, got %v", bad, err)
		}
	}
	if got := profileZone(t, beaCtx, svc, adaID); got != "America/New_York" {
		t.Errorf("a refused report changed the zone to %q", got)
	}
}

func TestShowLocalTimeSwitch(t *testing.T) {
	svc := auth.New(dbtest.New(t), auth.Options{Argon2Params: testArgon2})
	adaCtx, _ := signIn(t, svc, "ada", "correct horse battery")
	beaCtx, _ := signIn(t, svc, "bea", "correct horse battery")
	adaID := authctx.UserID(adaCtx)
	if err := reportZone(adaCtx, svc, "Europe/Lisbon"); err != nil {
		t.Fatal(err)
	}

	off := false
	res, err := svc.UpdateProfile(adaCtx, connect.NewRequest(&authv1.UpdateProfileRequest{
		DisplayName: "ada", ShowLocalTime: &off,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.User.ShowLocalTime {
		t.Error("show_local_time still on after turning it off")
	}
	// Hidden from everyone, the person's own page included.
	if got := profileZone(t, beaCtx, svc, adaID); got != "" {
		t.Errorf("another reader sees zone %q with the switch off", got)
	}
	if got := profileZone(t, adaCtx, svc, adaID); got != "" {
		t.Errorf("own profile carries zone %q with the switch off", got)
	}

	// An update that leaves the switch unset leaves it alone.
	if _, err := svc.UpdateProfile(adaCtx, connect.NewRequest(&authv1.UpdateProfileRequest{DisplayName: "Ada"})); err != nil {
		t.Fatal(err)
	}
	me, err := svc.GetMe(adaCtx, connect.NewRequest(&authv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if me.Msg.User.ShowLocalTime {
		t.Error("an update without the switch turned it back on")
	}

	on := true
	if _, err := svc.UpdateProfile(adaCtx, connect.NewRequest(&authv1.UpdateProfileRequest{
		DisplayName: "Ada", ShowLocalTime: &on,
	})); err != nil {
		t.Fatal(err)
	}
	if got := profileZone(t, beaCtx, svc, adaID); got != "Europe/Lisbon" {
		t.Errorf("zone with the switch back on = %q", got)
	}
}

func TestNoLocalTimeForBotsOrDeletedAccounts(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	beaCtx, _ := signIn(t, svc, "bea", "correct horse battery")
	adaCtx, _ := signIn(t, svc, "ada", "correct horse battery")
	adaID := authctx.UserID(adaCtx)
	bg := context.Background()

	bot, err := svc.CreateBot(bg, "uptime", "Uptime", ownerID(t, pool))
	if err != nil {
		t.Fatal(err)
	}
	// A bot never reports one; a zone in its row anyway stays unsent.
	if _, err := pool.Exec(bg, `UPDATE users SET time_zone = 'Europe/Lisbon' WHERE id = $1`, bot.ID); err != nil {
		t.Fatal(err)
	}
	if got := profileZone(t, beaCtx, svc, bot.ID); got != "" {
		t.Errorf("bot profile carries zone %q", got)
	}
	// And a bot's own token may not report one.
	asBot := authctx.WithIdentity(bg, authctx.Identity{UserID: bot.ID, Role: authctx.RoleMember, Kind: authctx.KindBot})
	if err := reportZone(asBot, svc, "Europe/Lisbon"); codeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("bot caller: want failed_precondition, got %v", err)
	}

	// A deleted row that still holds a zone stays unsent.
	if err := reportZone(adaCtx, svc, "Europe/Lisbon"); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(bg, `UPDATE users SET deleted_at = now(), deactivated_at = now() WHERE id = $1`, adaID); err != nil {
		t.Fatal(err)
	}
	if got := profileZone(t, beaCtx, svc, adaID); got != "" {
		t.Errorf("deleted account's profile carries zone %q", got)
	}

	// Deleting an account the real way blanks the zone in its row.
	cyCtx, _ := signIn(t, svc, "cyd", "correct horse battery")
	cyID := authctx.UserID(cyCtx)
	if err := reportZone(cyCtx, svc, "Asia/Tokyo"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.DeleteAccount(cyCtx, connect.NewRequest(&authv1.DeleteAccountRequest{})); err != nil {
		t.Fatal(err)
	}
	var stored string
	if err := pool.QueryRow(bg, `SELECT time_zone FROM users WHERE id = $1`, cyID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != "" {
		t.Errorf("deleted account still stores zone %q", stored)
	}
	// A report already past the credential check when the deletion
	// committed writes nothing.
	if err := reportZone(cyCtx, svc, "Asia/Tokyo"); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(bg, `SELECT time_zone FROM users WHERE id = $1`, cyID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != "" {
		t.Errorf("a late report stored zone %q on a deleted account", stored)
	}
}
