import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { errorText, isSignedOut } from "../../api/errors";
import { logout } from "../../api/logout";
import { useInstanceStatus, useMyEmail } from "../../api/queries";
import type { GetMeResponse, MyEmail } from "../../gen/stoop/auth/v1/auth_pb";
import { DeleteAccountForm } from "../DeleteAccountForm";
import { EmailAddressForm } from "../EmailAddressForm";
import { FrontDoor } from "../FrontDoor";
import { SentStep } from "./SentStep";
import { gateStep } from "./state";

// Shown by AppShell in place of the app while this server requires an
// email address and the account has no confirmed one (GetMe's
// emailRequired). The server refuses everything else until the link is
// opened; asking GetMe again then lets the app in.
export function EmailGate() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: email } = useMyEmail();
  const { data: status } = useInstanceStatus();
  const [editing, setEditing] = useState(false);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const step = gateStep({ email, editing, needsConfirm, deleting });
  const server = status?.instanceName || "this server";

  // The link may be opened anywhere, this tab's own browser or another
  // device: coming back to the tab asks who the person is again.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") {
        void queryClient.invalidateQueries({ queryKey: ["me"] });
      }
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [queryClient]);

  const sent = async (next: MyEmail | undefined) => {
    setEditing(false);
    if (next) {
      queryClient.setQueryData<GetMeResponse>(
        ["me"],
        (old) => old && { ...old, email: next },
      );
    } else {
      await queryClient.invalidateQueries({ queryKey: ["me"] });
    }
  };

  const logOut = async () => {
    setBusy(true);
    setError(null);
    try {
      await logout(queryClient);
      await navigate({ to: "/login" });
    } catch (err) {
      // The session ended meanwhile: asking again sends AppShell to login.
      if (isSignedOut(err)) {
        void queryClient.invalidateQueries({ queryKey: ["me"] });
      }
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <FrontDoor>
      <div
        className={`front-door-form email-gate ${step === "delete" ? "delete-account" : ""}`}
      >
        {step === "delete" ? (
          <>
            <h2 className="front-door-heading">Delete your account</h2>
            <DeleteAccountForm onKeep={() => setDeleting(false)} />
          </>
        ) : step === "sent" ? (
          <SentStep
            address={email?.pendingAddress ?? ""}
            server={server}
            onDifferent={() => setEditing(true)}
          />
        ) : (
          <>
            <h2 className="front-door-heading">Email address</h2>
            <p className="login-subtitle">Add one to carry on to {server}.</p>
            {step === "confirm" ? (
              <button
                type="button"
                className="primary"
                onClick={() =>
                  void navigate({ to: "/confirm", search: { next: "/" } })
                }
              >
                Confirm it's you
              </button>
            ) : (
              <EmailAddressForm
                onSent={(next) => void sent(next)}
                onClose={
                  email?.pendingAddress ? () => setEditing(false) : undefined
                }
                onNeedsConfirm={() => setNeedsConfirm(true)}
              />
            )}
          </>
        )}
        {error && (
          <p className="error front-door-error" role="alert">
            {error}
          </p>
        )}
        {step !== "delete" && (
          <div className="email-gate-ways-out">
            <button
              type="button"
              className="link front-door-aside-link"
              onClick={logOut}
              disabled={busy}
            >
              Log out
            </button>
            {status?.selfDeletion && (
              <button
                type="button"
                className="link front-door-aside-link"
                onClick={() => setDeleting(true)}
                disabled={busy}
              >
                Delete account
              </button>
            )}
          </div>
        )}
      </div>
    </FrontDoor>
  );
}
