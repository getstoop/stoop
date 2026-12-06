import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { authClient } from "../api/clients";
import { errorText, isSignedOut } from "../api/errors";
import { logout } from "../api/logout";
import { TERMS, TERMS_VERSION } from "../core/terms";
import type { GetMeResponse } from "../gen/stoop/auth/v1/auth_pb";
import { FrontDoor } from "./FrontDoor";
import { TermsText } from "./TermsText";

// Shown by AppShell in place of the app until the account has accepted
// the bundled terms (docs/architecture/web.md → The terms gate).
// `changed` is an account that accepted an older version.
export function TermsGate({ changed }: { changed: boolean }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const failed = (err: unknown) => {
    // The session ended meanwhile: asking again sends AppShell to login.
    if (isSignedOut(err)) {
      void queryClient.invalidateQueries({ queryKey: ["me"] });
    }
    setError(errorText(err));
    setBusy(false);
  };

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await authClient.acceptTerms({ version: TERMS_VERSION });
      // The cached account now says so, which is what lets the app in.
      const cached = queryClient.setQueryData<GetMeResponse>(["me"], (old) =>
        old?.user
          ? {
              ...old,
              user: {
                ...old.user,
                acceptedTermsVersion: res.acceptedTermsVersion,
              },
            }
          : old,
      );
      // Nothing cached to write onto: ask the server, which now says so.
      if (!cached?.user) {
        await queryClient.invalidateQueries({ queryKey: ["me"] });
      }
    } catch (err) {
      failed(err);
    }
  };

  const decline = async () => {
    setBusy(true);
    setError(null);
    try {
      await logout(queryClient);
      await navigate({ to: "/login" });
    } catch (err) {
      failed(err);
    }
  };

  return (
    <FrontDoor>
      <div className="front-door-form wide terms-gate">
        <h2 className="front-door-heading">
          {changed ? "The terms have changed" : TERMS.title}
        </h2>
        <p className="login-subtitle">
          {changed
            ? "Accept the new terms to carry on."
            : "Accept these to carry on."}
        </p>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable by keyboard */}
        <section className="terms-box" tabIndex={0} aria-label={TERMS.title}>
          <TermsText />
        </section>
        {error && (
          <p className="error front-door-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="primary"
          onClick={accept}
          disabled={busy}
        >
          Accept
        </button>
        <button
          type="button"
          className="link front-door-aside-link"
          onClick={decline}
          disabled={busy}
        >
          Decline and log out
        </button>
      </div>
    </FrontDoor>
  );
}
