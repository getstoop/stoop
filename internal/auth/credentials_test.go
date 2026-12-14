package auth_test

import (
	"context"
	"crypto/sha256"
	"slices"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

// mintToken writes a personal token straight into the table; the RPC that
// mints one arrives with personal tokens.
func mintToken(t *testing.T, pool *pgxpool.Pool, holderID string, grants []string, bounded bool, spaces ...string) string {
	t.Helper()
	ctx := context.Background()
	token := uuid.NewString()
	hash := sha256.Sum256([]byte(token))
	credID := uuid.NewString()
	if _, err := pool.Exec(ctx,
		`INSERT INTO credentials (id, holder_id, kind, token_hash, grants, bounded)
		 VALUES ($1, $2, 'personal_token', $3, $4, $5)`,
		credID, holderID, hash[:], grants, bounded); err != nil {
		t.Fatal(err)
	}
	// A space bound names its holder's membership of the space, which
	// the database requires to exist.
	for _, spaceID := range spaces {
		if _, err := pool.Exec(ctx, `INSERT INTO space_members (space_id, user_id, role, user_kind)
			VALUES ($1, $2, 'member', 'person') ON CONFLICT DO NOTHING`, spaceID, holderID); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO credential_bounds (credential_id, space_id, member_id, member_since)
			SELECT $1, space_id, user_id, joined_at FROM space_members WHERE space_id = $2 AND user_id = $3`, credID, spaceID, holderID); err != nil {
			t.Fatal(err)
		}
	}
	return token
}

func TestSessionIsACredential(t *testing.T) {
	svc := auth.New(dbtest.New(t), auth.Options{Argon2Params: testArgon2})
	ctx, _ := signIn(t, svc, "ada", "correct horse battery")
	id, _ := authctx.From(ctx)
	if id.Kind != authctx.KindPerson || id.Credential.Kind != authctx.CredentialSession {
		t.Errorf("want a person holding a session, got %q holding %q", id.Kind, id.Credential.Kind)
	}
	if id.SessionID == "" || id.SessionID != id.Credential.ID {
		t.Errorf("session id %q should be the credential id %q", id.SessionID, id.Credential.ID)
	}
	if id.Credential.Grants != nil || id.Credential.Bounded {
		t.Error("a session covers everything, unbounded")
	}
}

func TestGetMePermissions(t *testing.T) {
	svc := auth.New(dbtest.New(t), auth.Options{Argon2Params: testArgon2})
	admin, _ := signIn(t, svc, "casey", "correct horse battery") // the first account is admin
	member, _ := signIn(t, svc, "ada", "correct horse battery")
	has := func(ctx context.Context, p accessv1.Permission) bool {
		t.Helper()
		res, err := svc.GetMe(ctx, connect.NewRequest(&authv1.GetMeRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return slices.Contains(res.Msg.Permissions, p)
	}

	if !has(admin, accessv1.Permission_PERMISSION_INSTANCE_READ) || !has(admin, accessv1.Permission_PERMISSION_ACCOUNT_SECURITY) {
		t.Error("an admin's session should list instance.read and account.security")
	}
	if has(member, accessv1.Permission_PERMISSION_INSTANCE_READ) || !has(member, accessv1.Permission_PERMISSION_PROFILE_MANAGE) {
		t.Error("a member lists their own-account actions and no instance ones")
	}
	if has(admin, accessv1.Permission_PERMISSION_CHANNELS_MANAGE) {
		t.Error("space actions arrive on each Space, not on GetMe")
	}

	id, _ := authctx.From(admin)
	id.Credential = authctx.Credential{Kind: authctx.CredentialPersonalToken, Grants: []authctx.Action{authctx.InstanceRead}}
	narrow := authctx.WithIdentity(context.Background(), id)
	if !has(narrow, accessv1.Permission_PERMISSION_INSTANCE_READ) ||
		has(narrow, accessv1.Permission_PERMISSION_PROFILE_MANAGE) || has(narrow, accessv1.Permission_PERMISSION_ACCOUNT_SECURITY) {
		t.Error("a token lists only what it was granted, and never account.security")
	}
}

func TestBotsNeverGetASession(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	ctx := context.Background()
	creds := &authv1.RegisterRequest{Username: "uptime", Password: "correct horse battery"}
	if _, err := svc.Register(ctx, connect.NewRequest(creds)); err != nil {
		t.Fatal(err)
	}
	// The first account is admin and owner; a bot can be neither, so it
	// steps down as it changes kind.
	if _, err := pool.Exec(ctx, `UPDATE users SET kind = 'bot', role = 'member', is_owner = false, created_by = id WHERE username = 'uptime'`); err != nil {
		t.Fatal(err)
	}
	res, err := svc.Login(ctx, connect.NewRequest(&authv1.LoginRequest{Username: creds.Username, Password: creds.Password}))
	if err == nil {
		t.Fatalf("a bot signed in and got token %q", res.Msg.Token)
	}
}

func TestTokenBounds(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	signedIn, _ := signIn(t, svc, "ada", "correct horse battery")
	ada, _ := authctx.From(signedIn)
	ctx := context.Background()

	spaceID := uuid.NewString()
	if _, err := pool.Exec(ctx, `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Homelab', $2)`, spaceID, ada.UserID); err != nil {
		t.Fatal(err)
	}
	token := mintToken(t, pool, ada.UserID, []string{"messages.read"}, true, spaceID)

	id, err := svc.VerifyToken(ctx, token)
	if err != nil {
		t.Fatal(err)
	}
	if id.SessionID != "" || id.Credential.Kind != authctx.CredentialPersonalToken {
		t.Errorf("a token is not a session: %+v", id)
	}
	if !slices.Equal(id.Credential.Grants, []authctx.Action{authctx.MessagesRead}) {
		t.Errorf("grants = %v", id.Credential.Grants)
	}
	if !id.Credential.Reaches(spaceID, "") || id.Credential.Reaches("", "") {
		t.Error("the token should reach its space and nothing else")
	}

	// The space goes, and its bound row with it: the token must not widen.
	if _, err := pool.Exec(ctx, `DELETE FROM spaces WHERE id = $1`, spaceID); err != nil {
		t.Fatal(err)
	}
	id, err = svc.VerifyToken(ctx, token)
	if err != nil {
		t.Fatal(err)
	}
	if !id.Credential.Bounded || len(id.Credential.Spaces) != 0 || id.Credential.Reaches(spaceID, "") {
		t.Errorf("a token whose bounds are gone must reach nothing: %+v", id.Credential)
	}
}

func TestDeactivationRevokesEveryCredential(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	signIn(t, svc, "casey", "correct horse battery") // the admin, so ada can be deactivated
	signedIn, session := signIn(t, svc, "ada", "correct horse battery")
	ada, _ := authctx.From(signedIn)
	ctx := context.Background()
	mintToken(t, pool, ada.UserID, []string{"messages.read"}, false)

	if _, err := svc.SetAccountActive(ctx, ada.UserID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.VerifyToken(ctx, session); err == nil {
		t.Error("the session still verifies")
	}
	var credentials int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM credentials WHERE holder_id = $1`, ada.UserID).Scan(&credentials); err != nil {
		t.Fatal(err)
	}
	if credentials != 0 {
		t.Errorf("%d credentials left after deactivation", credentials)
	}
}

// EnsureDeactivated, a report's deactivation, may be a retry after a
// deactivation whose revocation failed: it keeps the time the account
// was deactivated and revokes what is left. It refuses the owner as
// SetAccountActive does.
func TestEnsureDeactivatedRevokesOnRetry(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	signedInCasey, _ := signIn(t, svc, "casey", "correct horse battery")
	casey, _ := authctx.From(signedInCasey)
	signedIn, session := signIn(t, svc, "ada", "correct horse battery")
	ada, _ := authctx.From(signedIn)
	ctx := context.Background()
	mintToken(t, pool, ada.UserID, []string{"messages.read"}, false)
	// Deactivated an hour ago, with every credential still there.
	var deactivatedAt time.Time
	if err := pool.QueryRow(ctx,
		`UPDATE users SET deactivated_at = date_trunc('second', now()) - interval '1 hour' WHERE id = $1 RETURNING deactivated_at`,
		ada.UserID).Scan(&deactivatedAt); err != nil {
		t.Fatal(err)
	}

	if err := svc.EnsureDeactivated(ctx, ada.UserID); err != nil {
		t.Fatal(err)
	}
	var credentials int
	var kept time.Time
	if err := pool.QueryRow(ctx,
		`SELECT (SELECT count(*) FROM credentials WHERE holder_id = $1), deactivated_at FROM users WHERE id = $1`,
		ada.UserID).Scan(&credentials, &kept); err != nil {
		t.Fatal(err)
	}
	if credentials != 0 {
		t.Errorf("%d credentials left after the retry", credentials)
	}
	if _, err := svc.VerifyToken(ctx, session); err == nil {
		t.Error("the session still verifies")
	}
	if !kept.Equal(deactivatedAt) {
		t.Errorf("deactivated_at moved from %v to %v", deactivatedAt, kept)
	}

	if err := svc.EnsureDeactivated(ctx, casey.UserID); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("deactivating the owner: %v", err)
	}
}

func TestLastAdminIsAlwaysAPerson(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	ctx := context.Background()
	if _, err := svc.Register(ctx, connect.NewRequest(&authv1.RegisterRequest{Username: "casey", Password: "correct horse battery"})); err != nil {
		t.Fatal(err)
	}
	// A bot can't be an admin at all, so it can never be the one that
	// keeps the guard satisfied.
	if _, err := pool.Exec(ctx,
		`INSERT INTO users (id, username, role, kind, created_by) VALUES ($1, 'opsbot', 'admin', 'bot', (SELECT id FROM users WHERE kind = 'person' ORDER BY created_at LIMIT 1))`, uuid.NewString()); err == nil {
		t.Fatal("the schema accepted an admin bot")
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO users (id, username, role, kind, created_by) VALUES ($1, 'opsbot', 'member', 'bot', (SELECT id FROM users WHERE kind = 'person' ORDER BY created_at LIMIT 1))`, uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetRoleByUsername(ctx, "opsbot", authctx.RoleAdmin); err == nil {
		t.Error("promoted a bot from the command line")
	}
	if n, err := svc.CountActiveAdmins(ctx); err != nil || n != 1 {
		t.Errorf("CountActiveAdmins = %d, %v; want 1", n, err)
	}
	if _, err := svc.SetRoleByUsername(ctx, "casey", authctx.RoleMember); err == nil {
		t.Error("demoted the last admin")
	}
}

// Two admins demoting each other at the same moment must leave one. The
// roster lock makes the count and the write one step; without it both
// see "two left" and the server ends up with none.
func TestLastAdminGuardIsAtomic(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	ctx := context.Background()
	ids := map[string]string{}
	for _, name := range []string{"casey", "ada"} {
		res, err := svc.Register(ctx, connect.NewRequest(&authv1.RegisterRequest{Username: name, Password: "correct horse battery"}))
		if err != nil {
			t.Fatal(err)
		}
		ids[name] = res.Msg.User.Id
	}
	for round := 0; round < 10; round++ {
		for _, id := range ids {
			if _, err := svc.SetAccountRole(ctx, id, authctx.RoleAdmin); err != nil {
				t.Fatal(err)
			}
		}
		var wg sync.WaitGroup
		for _, id := range ids {
			wg.Add(1)
			go func(id string) {
				defer wg.Done()
				_, _ = svc.SetAccountRole(ctx, id, authctx.RoleMember)
			}(id)
		}
		wg.Wait()
		if n, err := svc.CountActiveAdmins(ctx); err != nil || n != 1 {
			t.Fatalf("round %d: %d admins left, %v", round, n, err)
		}
	}
	// The same lock guards deactivation.
	for _, id := range ids {
		if _, err := svc.SetAccountRole(ctx, id, authctx.RoleAdmin); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	for _, id := range ids {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			_, _ = svc.SetAccountActive(ctx, id, false)
		}(id)
	}
	wg.Wait()
	if n, _ := svc.CountActiveAdmins(ctx); n != 1 {
		t.Fatalf("deactivation left %d admins", n)
	}
}
