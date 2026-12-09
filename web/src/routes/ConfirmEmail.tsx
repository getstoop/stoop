import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { authClient } from "../api/clients";
import { errorText } from "../api/errors";
import { useMe } from "../api/queries";
import { FrontDoor } from "../components/FrontDoor";

const NO_TOKEN = "Open the link from your email again.";

// Where an email's confirmation link lands, signed in or not. Nothing is
// sent until Confirm, so a mail scanner opening the link confirms nothing.
export function ConfirmEmailPage() {
  const search = useSearch({ from: "/confirm-email" });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: me, isPending: meLoading } = useMe();
  const [token] = useState(search.token);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : NO_TOKEN);

  // The token stays in memory only, out of the address bar and history.
  useEffect(() => {
    if (search.token) {
      void navigate({ to: "/confirm-email", search: {}, replace: true });
    }
  }, [search.token, navigate]);

  const confirm = async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await authClient.confirmEmail({ token });
      setDone(true);
      if (me) await queryClient.invalidateQueries({ queryKey: ["me"] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FrontDoor>
      <div className="front-door-form">
        <h2 className="front-door-heading">Confirm your email</h2>
        {done ? (
          <>
            <p className="login-subtitle">Email address confirmed.</p>
            {meLoading ? null : me ? (
              <Link className="link front-door-aside-link" to="/">
                Open Stoop
              </Link>
            ) : (
              <Link className="link front-door-aside-link" to="/login">
                Sign in
              </Link>
            )}
          </>
        ) : (
          <>
            <p className="login-subtitle">
              Confirm this email address for your account.
            </p>
            {error && (
              <p className="error front-door-error" role="alert">
                {error}
              </p>
            )}
            {token && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void confirm()}
              >
                {busy ? "Confirming…" : "Confirm"}
              </button>
            )}
            {/* Both ways out, whoever is looking: a refused link (the
                address taken, the link spent) leaves nothing else here. */}
            <div className="front-door-aside-links">
              <Link className="link front-door-aside-link" to="/login">
                Back to sign in
              </Link>
              <Link className="link front-door-aside-link" to="/">
                Open Stoop
              </Link>
            </div>
          </>
        )}
      </div>
    </FrontDoor>
  );
}
