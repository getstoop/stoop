package auth_test

import (
	"context"
	"testing"

	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

func TestListAdmins(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	ctx := context.Background()

	dbtest.NewUser(t, pool, "member", "member")
	zed := dbtest.NewUser(t, pool, "zed", "admin")
	owner := dbtest.NewUser(t, pool, "owner", "admin")
	bea := dbtest.NewUser(t, pool, "bea", "admin")
	gone := dbtest.NewUser(t, pool, "gone", "admin")
	for _, statement := range []struct {
		sql string
		id  string
	}{
		{`UPDATE users SET is_owner = true WHERE id = $1`, owner},
		{`UPDATE users SET display_name = 'alma' WHERE id = $1`, zed},
		{`UPDATE users SET display_name = 'Bea' WHERE id = $1`, bea},
		{`UPDATE users SET deactivated_at = now() WHERE id = $1`, gone},
	} {
		if _, err := pool.Exec(ctx, statement.sql, statement.id); err != nil {
			t.Fatal(err)
		}
	}

	admins, err := svc.ListAdmins(ctx)
	if err != nil {
		t.Fatal(err)
	}
	// The owner, then by display name whatever its case.
	want := []string{owner, zed, bea}
	if len(admins) != len(want) {
		t.Fatalf("%d admins, want %d: %+v", len(admins), len(want), admins)
	}
	for index, id := range want {
		if admins[index].ID != id || admins[index].IsOwner != (id == owner) {
			t.Errorf("row %d = %+v, want id %s", index, admins[index], id)
		}
	}
}
