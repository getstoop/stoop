package auth_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"testing"

	"connectrpc.com/connect"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

// fakeContact is the server's contact as the instance module would report
// it; empty until a test sets one.
type fakeContact struct {
	mu      sync.Mutex
	contact string
	err     error
}

func (f *fakeContact) ServerContact(context.Context) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.contact, f.err
}

func (f *fakeContact) set(contact string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.contact = contact
}

const noAccountsYet = "This server isn't accepting new accounts yet."

// refusedForNoContact reports whether err is the generic refusal.
func refusedForNoContact(err error) bool {
	var refusal *connect.Error
	return errors.As(err, &refusal) && refusal.Code() == connect.CodePermissionDenied && refusal.Message() == noAccountsYet
}

// Until the server has a contact only the first account can be created:
// not by open registration, not with an invite, not by an admin.
func TestRegisterNeedsAServerContact(t *testing.T) {
	svc := auth.New(dbtest.New(t), auth.Options{Argon2Params: testArgon2})
	policy := &fakePolicy{policy: auth.PolicyOpen}
	invites := &fakeInvites{code: "GOODCODE12", uses: 2}
	contact := &fakeContact{}
	svc.UseRegistrationPorts(policy, invites)
	svc.UseServerContact(contact)
	ctx := context.Background()

	first, err := register(svc, ctx, "founder", "")
	if err != nil {
		t.Fatalf("the first account with no contact set: %v", err)
	}
	adminCtx := authctx.WithIdentity(ctx, authctx.Identity{UserID: first.User.Id, Role: authctx.RoleAdmin})

	if _, err := register(svc, ctx, "walkin", ""); !refusedForNoContact(err) {
		t.Errorf("open registration with no contact: %v", err)
	}
	if _, err := register(svc, adminCtx, "made_by_admin", ""); !refusedForNoContact(err) {
		t.Errorf("an admin creating an account with no contact: %v", err)
	}
	policy.policy = auth.PolicyInvite
	if _, err := register(svc, ctx, "invited", "GOODCODE12"); !refusedForNoContact(err) {
		t.Errorf("an invited sign-up with no contact: %v", err)
	}
	// The refusal says the same whatever the invite, and spends nothing.
	if _, err := register(svc, ctx, "badcode", "nope"); !refusedForNoContact(err) {
		t.Errorf("a bad invite with no contact: %v", err)
	}
	if len(invites.redeemed) != 0 {
		t.Errorf("a refused sign-up redeemed an invite: %v", invites.redeemed)
	}
	for _, name := range []string{"walkin", "made_by_admin", "invited"} {
		if _, err := svc.Login(ctx, connect.NewRequest(&authv1.LoginRequest{Username: name, Password: "correct horse battery"})); err == nil {
			t.Errorf("%s has an account after a refused registration", name)
		}
	}
	// The account that exists still signs in.
	if _, err := svc.Login(ctx, connect.NewRequest(&authv1.LoginRequest{Username: "founder", Password: "correct horse battery"})); err != nil {
		t.Errorf("the first account signing in with no contact: %v", err)
	}

	contact.set("admin@example.com")
	if _, err := register(svc, ctx, "invited", "GOODCODE12"); err != nil {
		t.Errorf("an invited sign-up once a contact is set: %v", err)
	}
	if _, err := register(svc, adminCtx, "made_by_admin", ""); err != nil {
		t.Errorf("an admin creating an account once a contact is set: %v", err)
	}
	policy.policy = auth.PolicyOpen
	if _, err := register(svc, ctx, "walkin", ""); err != nil {
		t.Errorf("open registration once a contact is set: %v", err)
	}
}

// A race for the first account on a server with no contact admits exactly
// one: the others are refused, and none of them is left as a member.
func TestFirstAccountRaceWithNoContact(t *testing.T) {
	svc := auth.New(dbtest.New(t), auth.Options{Argon2Params: testArgon2})
	svc.UseServerContact(&fakeContact{})
	ctx := context.Background()

	const racers = 8
	var wg sync.WaitGroup
	results := make(chan error, racers)
	for i := range racers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := register(svc, ctx, fmt.Sprintf("user%d", i), "")
			results <- err
		}()
	}
	wg.Wait()
	close(results)

	created := 0
	for err := range results {
		switch {
		case err == nil:
			created++
		case !refusedForNoContact(err):
			t.Errorf("a racer failed some other way: %v", err)
		}
	}
	if created != 1 {
		t.Errorf("%d accounts created, want exactly the first", created)
	}
}

// A contact that can't be read creates nobody after the first account,
// which needs no contact and so is created all the same.
func TestRegisterWhenTheContactCannotBeRead(t *testing.T) {
	svc := auth.New(dbtest.New(t), auth.Options{Argon2Params: testArgon2})
	contact := &fakeContact{err: errors.New("database gone")}
	svc.UseServerContact(contact)
	ctx := context.Background()
	if _, err := register(svc, ctx, "founder", ""); err != nil {
		t.Fatalf("the first account with an unreadable contact: %v", err)
	}
	if _, err := register(svc, ctx, "walkin", ""); err == nil || refusedForNoContact(err) {
		t.Errorf("registration with an unreadable contact: %v", err)
	}
}

// A first sign-in through a login provider is a new account like any
// other, and comes back to the login page with the generic refusal.
func TestSocialRegistrationNeedsAServerContact(t *testing.T) {
	svc := auth.New(dbtest.New(t), auth.Options{Argon2Params: testArgon2})
	invites := &fakeInvites{code: "GOODCODE12", uses: 1}
	contact := &fakeContact{}
	svc.UseRegistrationPorts(&fakePolicy{policy: auth.PolicyOpen}, invites)
	svc.UseServerContact(contact)
	rig := newSocialRig(t, svc)

	// The first account is created with no contact set.
	if loc := rig.run(t, &http.Client{}, "/auth/oidc/sso/start"); loc != "/?welcome=1" {
		t.Fatalf("the first account landed on %q", loc)
	}

	rig.idp.sub = "sub-2"
	if loc := rig.run(t, &http.Client{}, "/auth/oidc/sso/start"); loc != "/login?error=not_yet" {
		t.Errorf("a provider sign-up with no contact landed on %q", loc)
	}
	if loc := rig.run(t, &http.Client{}, "/auth/oidc/sso/start?invite=GOODCODE12"); loc != "/login?error=not_yet" {
		t.Errorf("an invited provider sign-up with no contact landed on %q", loc)
	}
	if len(invites.redeemed) != 0 {
		t.Errorf("a refused sign-up redeemed an invite: %v", invites.redeemed)
	}

	// Someone who already has an account signs in as before.
	rig.idp.sub = "sub-1"
	if loc := rig.run(t, &http.Client{}, "/auth/oidc/sso/start"); loc != "/" {
		t.Errorf("an existing account signing in with no contact landed on %q", loc)
	}

	contact.set("https://example.com/contact")
	rig.idp.sub = "sub-2"
	if loc := rig.run(t, &http.Client{}, "/auth/oidc/sso/start"); loc != "/?welcome=1" {
		t.Errorf("a provider sign-up once a contact is set landed on %q", loc)
	}
}
