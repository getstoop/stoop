import { useWaitingToConfirm } from "../../api/recentSignIn";
import { LoginProvidersForm } from "../../components/LoginProvidersForm";

// Its own tab: sign-in with an identity people already have (OIDC).
// Every change here needs a recent sign-in, so while the tab's banner
// asks for one the whole section waits (ConfirmBanner).
export function LoginProvidersSection() {
  const waiting = useWaitingToConfirm();
  return (
    <section className="card needs-confirm" inert={waiting}>
      <h3>Login providers</h3>
      <p className="hint">
        Let people sign in with an identity they already have — a self-hosted
        IdP (Authentik, Keycloak, Pocket ID) or Google/Microsoft. Register the
        callback URL in the provider's console and paste the client id and
        secret here.
      </p>
      <LoginProvidersForm />
    </section>
  );
}
