package auth_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
)

// confirmIfMine is the call the link's page makes on load.
func confirmIfMine(ctx context.Context, svc *auth.Service, token string) (bool, error) {
	res, err := svc.ConfirmEmail(ctx, connect.NewRequest(&authv1.ConfirmEmailRequest{Token: token, OnlyIfMine: true}))
	if err != nil {
		return false, err
	}
	return res.Msg.Confirmed, nil
}

func TestConfirmEmailOnlyIfMine(t *testing.T) {
	svc, pool, _ := emailService(t)
	caseyCtx, _ := signIn(t, svc, "casey", casePassword)
	adaCtx, _ := signIn(t, svc, "ada", casePassword)
	caseyID := userIDOf(t, caseyCtx, svc)
	if _, err := requestEmail(caseyCtx, svc, "casey@example.com"); err != nil {
		t.Fatal(err)
	}
	token := mintLink(t, pool, caseyID, "casey@example.com", time.Now().Add(time.Hour))

	// Casey's identity without a session, as a personal token carries it.
	caseyIdentity, _ := authctx.From(caseyCtx)
	caseyIdentity.SessionID = ""
	notASession := authctx.WithIdentity(context.Background(), caseyIdentity)

	// Nobody, another account, and a credential that is not a session:
	// nothing changes and the link stays good.
	for name, ctx := range map[string]context.Context{
		"signed out": context.Background(), "another account": adaCtx, "not a session": notASession,
	} {
		confirmed, err := confirmIfMine(ctx, svc, token)
		if err != nil || confirmed {
			t.Errorf("%s: confirmed = %v, err = %v", name, confirmed, err)
		}
	}
	if got := myEmail(t, caseyCtx, svc); got.Address != "" || got.PendingAddress != "casey@example.com" {
		t.Errorf("after calls that were not casey's: %v", got)
	}

	// A token nobody holds is nobody's: no refusal, even to a session.
	for name, unknown := range map[string]string{"unknown": "nope", "empty": ""} {
		confirmed, err := confirmIfMine(caseyCtx, svc, unknown)
		if err != nil || confirmed {
			t.Errorf("%s token: confirmed = %v, err = %v", name, confirmed, err)
		}
	}

	// Casey's own session confirms.
	confirmed, err := confirmIfMine(caseyCtx, svc, token)
	if err != nil || !confirmed {
		t.Fatalf("casey's own link: confirmed = %v, err = %v", confirmed, err)
	}
	if got := myEmail(t, caseyCtx, svc); got.Address != "casey@example.com" || got.PendingAddress != "" {
		t.Errorf("after casey's own call: %v", got)
	}

	// Her spent link is refused as a press would be; to anyone else it
	// still says nothing.
	_, err = confirmIfMine(caseyCtx, svc, token)
	if codeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), "expired or was already used") {
		t.Errorf("casey's spent link: %v", err)
	}
	if confirmed, err := confirmIfMine(adaCtx, svc, token); err != nil || confirmed {
		t.Errorf("casey's spent link to ada: confirmed = %v, err = %v", confirmed, err)
	}
}

// The plain call still confirms whoever is asking, and says it did.
func TestConfirmEmailWithoutTheFlagIgnoresTheCaller(t *testing.T) {
	svc, pool, _ := emailService(t)
	caseyCtx, _ := signIn(t, svc, "casey", casePassword)
	adaCtx, _ := signIn(t, svc, "ada", casePassword)
	caseyID := userIDOf(t, caseyCtx, svc)
	callers := map[string]context.Context{"nobody": context.Background(), "ada": adaCtx}
	for name, ctx := range callers {
		address := "casey." + name + "@example.com"
		if _, err := requestEmail(caseyCtx, svc, address); err != nil {
			t.Fatal(err)
		}
		token := mintLink(t, pool, caseyID, address, time.Now().Add(time.Hour))
		res, err := svc.ConfirmEmail(ctx, connect.NewRequest(&authv1.ConfirmEmailRequest{Token: token}))
		if err != nil || !res.Msg.Confirmed {
			t.Fatalf("plain call by %s: %v %v", name, res, err)
		}
		if got := myEmail(t, caseyCtx, svc); got.Address != address {
			t.Errorf("after the plain call by %s: %v", name, got)
		}
	}
}

// Another account holds the address: for the link's own account the
// flagged call refuses and drops it, as a press does; for anyone else it
// leaves the address waiting.
func TestConfirmEmailOnlyIfMineAddressInUse(t *testing.T) {
	svc, pool, _ := emailService(t)
	caseyCtx, _ := signIn(t, svc, "casey", casePassword)
	adaCtx, _ := signIn(t, svc, "ada", casePassword)
	caseyID, adaID := userIDOf(t, caseyCtx, svc), userIDOf(t, adaCtx, svc)
	if _, err := requestEmail(adaCtx, svc, "shared@example.com"); err != nil {
		t.Fatal(err)
	}
	confirmed(t, caseyCtx, svc, pool, caseyID, "shared@example.com")
	token := mintLink(t, pool, adaID, "shared@example.com", time.Now().Add(time.Hour))

	for name, ctx := range map[string]context.Context{"signed out": context.Background(), "another account": caseyCtx} {
		if confirmed, err := confirmIfMine(ctx, svc, token); err != nil || confirmed {
			t.Errorf("%s: confirmed = %v, err = %v", name, confirmed, err)
		}
	}
	if got := myEmail(t, adaCtx, svc); got.PendingAddress != "shared@example.com" {
		t.Errorf("ada's address stopped waiting: %v", got)
	}

	_, err := confirmIfMine(adaCtx, svc, token)
	if codeOf(err) != connect.CodeAlreadyExists {
		t.Errorf("ada's own call: %v", err)
	}
	if got := myEmail(t, adaCtx, svc); got.PendingAddress != "" || got.Address != "" {
		t.Errorf("ada after her refusal: %v", got)
	}
}
