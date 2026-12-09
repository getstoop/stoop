import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { authClient } from "../api/clients";
import { addressTaken } from "../api/emailTaken";
import { errorText, isSignedOut } from "../api/errors";
import { logout } from "../api/logout";
import { useEmailRequired, useMe } from "../api/queries";
import { refetchMatching } from "../api/stale";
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
  const [leaving, setLeaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : NO_TOKEN);
  // Another account holds the address: the server has dropped it from
  // this one, so Confirm can only fail again and stays off.
  const [taken, setTaken] = useState(false);
  const { data: held } = useEmailRequired();
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The token stays in memory only, out of the address bar and history.
  useEffect(() => {
    if (search.token) {
      void navigate({ to: "/confirm-email", search: {}, replace: true });
    }
  }, [search.token, navigate]);

  // Confirm went dead under the keyboard: focus moves to the heading, as
  // the email step's faces do, rather than being dropped to the page.
  useEffect(() => {
    if (taken) headingRef.current?.focus();
  }, [taken]);

  // GetMe, asked after the server changed the account's addresses. Signed
  // in or not, loaded or not: a first load still out read the account
  // before the change, so it is asked again once it lands (api/stale.ts).
  // A failure settles too; the page goes on with what it has.
  const askMeAgain = () => refetchMatching(queryClient, ["me"]).catch(() => {});

  const confirm = async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await authClient.confirmEmail({ token });
      setDone(true);
      await askMeAgain();
    } catch (err) {
      setError(errorText(err));
      if (addressTaken(err)) {
        // Asked again first, so the email step or the account page opens
        // on the address form, not on a link that is no longer waiting.
        await askMeAgain();
        setTaken(true);
      }
    } finally {
      setBusy(false);
    }
  };

  // Signed in, /login would only pass the person back into the app, so
  // the way back to sign-in ends this device's session first.
  const logOut = async () => {
    setLeaving(true);
    setError(null);
    try {
      await logout(queryClient);
    } catch (err) {
      // Already signed out is where this was going anyway.
      if (!isSignedOut(err)) {
        setError(errorText(err));
        setLeaving(false);
        return;
      }
      queryClient.clear();
    }
    await navigate({ to: "/login" });
  };

  return (
    <FrontDoor>
      <div className="front-door-form">
        <h2 className="front-door-heading" ref={headingRef} tabIndex={-1}>
          Confirm your email
        </h2>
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
                disabled={busy || leaving || taken}
                onClick={() => void confirm()}
              >
                {busy ? "Confirming…" : "Confirm"}
              </button>
            )}
            {/* Both ways out, whoever is looking: a spent link leaves
                nothing else here. A taken address has one next move, to
                ask for another: the email step for a held account (/),
                else the account page's Email section. */}
            <div className="front-door-aside-links">
              {me && taken && (
                <Link
                  className="link front-door-aside-link"
                  to={held ? "/" : "/profile"}
                  search={held ? undefined : { tab: "security" }}
                >
                  Use a different address
                </Link>
              )}
              {me ? (
                <button
                  type="button"
                  className="link front-door-aside-link"
                  disabled={busy || leaving}
                  onClick={() => void logOut()}
                >
                  Log out
                </button>
              ) : (
                <Link className="link front-door-aside-link" to="/login">
                  Back to sign in
                </Link>
              )}
              {!taken && (
                <Link className="link front-door-aside-link" to="/">
                  Open Stoop
                </Link>
              )}
            </div>
          </>
        )}
      </div>
    </FrontDoor>
  );
}
