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

// Where an email's confirmation link lands, signed in or not. On load it
// asks the server to confirm only if this session is the link's account,
// and goes into the app when it did. For anyone else nothing changes
// until Confirm, so a mail scanner opening the link confirms nothing.
export function ConfirmEmailPage() {
  const search = useSearch({ from: "/confirm-email" });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: me, isPending: meLoading } = useMe();
  const [token] = useState(search.token);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [done, setDone] = useState(false);
  // Whether the page knows who is looking and its call on load, if there
  // was one to make, is over. Until then nothing can be pressed: the call
  // on load shows as a disabled "Confirming…" and the ways out stay away,
  // so nobody leaves while the page is about to move them.
  const [settled, setSettled] = useState(!token);
  const askedOnLoad = useRef(false);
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

  // onlyIfMine is the call on load: the server confirms only for the
  // link's own account, and that person goes on into the app. A press
  // confirms for anyone and ends on this page.
  const confirm = async (onlyIfMine: boolean) => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const { confirmed } = await authClient.confirmEmail({
        token,
        onlyIfMine,
      });
      if (!confirmed) return;
      if (!onlyIfMine) setDone(true);
      await askMeAgain();
      if (onlyIfMine) {
        // `held` is from before the confirmation: the email step, lifted
        // now, opens on home; otherwise the account page's Email section.
        await navigate(
          held
            ? { to: "/", replace: true }
            : { to: "/profile", search: { tab: "security" }, replace: true },
        );
      }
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

  // Once, when GetMe has answered: StrictMode runs effects twice, and a
  // second call would meet a spent link.
  // biome-ignore lint/correctness/useExhaustiveDependencies: confirm is new each render; the ref makes this run once
  useEffect(() => {
    if (!token || meLoading || askedOnLoad.current) return;
    askedOnLoad.current = true;
    if (me) void confirm(true).then(() => setSettled(true));
    else setSettled(true);
  }, [token, meLoading, me]);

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
            {token && (settled || busy) && (
              <button
                type="button"
                className="primary"
                disabled={busy || leaving || taken}
                onClick={() => void confirm(false)}
              >
                {busy ? "Confirming…" : "Confirm"}
              </button>
            )}
            {/* Both ways out, whoever is looking: a spent link leaves
                nothing else here. A taken address has one next move, to
                ask for another: the email step for a held account (/),
                else the account page's Email section. */}
            {settled && (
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
            )}
          </>
        )}
      </div>
    </FrontDoor>
  );
}
