import { LoginProvidersForm } from "../../components/LoginProvidersForm";

// Its own tab: sign-in with an identity people already have (OIDC).
// Every change here needs a recent sign-in, so while the tab's banner
// asks for one the section reads as waiting (ConfirmBanner) and the form
// greys what would start a change.
export function LoginProvidersSection() {
  return (
    <section className="card">
      <h3 className="needs-confirm">Login providers</h3>
      <p className="hint needs-confirm">
        Let people sign in with an identity they already have — a self-hosted
        IdP (Authentik, Keycloak, Pocket ID) or Google/Microsoft. Register the
        callback URL in the provider's console and paste the client id and
        secret here.
      </p>
      <LoginProvidersForm />
    </section>
  );
}
