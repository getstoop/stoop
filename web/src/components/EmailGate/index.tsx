import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { errorText, isSignedOut } from "../../api/errors";
import { logout } from "../../api/logout";
import { useInstanceStatus, useMyEmail, useSessions } from "../../api/queries";
import { useRecentSignIn } from "../../api/recentSignIn";
import { leaveVoice } from "../../api/voice";
import type { GetMeResponse, MyEmail } from "../../gen/stoop/auth/v1/auth_pb";
import { useVoiceStore } from "../../stores/voice";
import { DeleteAccountForm } from "../DeleteAccountForm";
import { EmailAddressForm } from "../EmailAddressForm";
import { FrontDoor } from "../FrontDoor";
import { SentStep } from "./SentStep";
import { type GateStep, gateStep } from "./state";

// Shown by AppShell in place of the app while this server requires an
// email address and the account has no confirmed one (GetMe's
// emailRequired). The server refuses everything else until the link is
// opened; asking GetMe again then lets the app in.
// `replacing`: the step took the place of the app or the terms step, whose
// focused control went with it, rather than opening a fresh page load.
export function EmailGate({ replacing = false }: { replacing?: boolean }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: email } = useMyEmail();
  const { data: status } = useInstanceStatus();
  const [editing, setEditing] = useState(false);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The face waits for the sessions, so an old sign-in opens on Confirm
  // it's you rather than flashing the form first. If they can't be read,
  // the form shows and a refusal (needsConfirm) still catches an old one.
  const recent = useRecentSignIn();
  const { isError: sessionsFailed } = useSessions();
  const ready = recent !== undefined || sessionsFailed;
  const oldSignIn = recent === false;
  const step = gateStep({ email, editing, needsConfirm, oldSignIn, deleting });
  const server = status?.instanceName || "this server";
  const faceRef = useRef<HTMLDivElement>(null);
  const shownStep = useRef<GateStep | null>(null);

  // A call outlives the app's shell, but its controls (the voice bar,
  // Leave) are in the shell, which the step replaces. Leave it rather than
  // keep the person in a room with no way out; the server refuses a new
  // join until the address is confirmed.
  useEffect(() => {
    if (useVoiceStore.getState().connection) void leaveVoice();
  }, []);

  // A new face takes focus at its heading, so a keyboard or screen reader
  // starts on it rather than on a control that went away. So does the
  // first face when the step replaced something on screen; on a fresh
  // page load the natural order stands.
  useEffect(() => {
    if (!ready || shownStep.current === step) return;
    const first = shownStep.current === null;
    shownStep.current = step;
    if (!first || replacing) {
      faceRef.current?.querySelector<HTMLElement>("h2")?.focus();
    }
  }, [ready, step, replacing]);

  // The link may be opened anywhere, this tab's own browser or another
  // device: coming back to the tab asks who the person is again. The
  // sent face also asks on a timer (SentStep).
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
    }
    // Asked again either way: an address confirmed elsewhere meanwhile
    // comes back as the account's own, and only GetMe says the hold is off.
    await queryClient.invalidateQueries({ queryKey: ["me"] });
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

  if (!ready) {
    // Inside the frame, so the nameplate mounts once (FrontDoor).
    return (
      <FrontDoor>
        <p className="front-door-form muted">Loading…</p>
      </FrontDoor>
    );
  }

  return (
    <FrontDoor>
      <div
        ref={faceRef}
        className={`front-door-form email-gate ${step === "delete" ? "delete-account" : ""}`}
      >
        {step === "delete" ? (
          <>
            <h2 className="front-door-heading" tabIndex={-1}>
              Delete your account
            </h2>
            {oldSignIn && (
              <>
                <p className="login-subtitle">
                  Confirm it's you to delete your account.
                </p>
                <ConfirmButton />
              </>
            )}
            <DeleteAccountForm
              blocked={oldSignIn}
              onKeep={() => setDeleting(false)}
            />
          </>
        ) : step === "sent" ? (
          <SentStep
            address={email?.pendingAddress ?? ""}
            server={server}
            onDifferent={() => setEditing(true)}
          />
        ) : (
          <>
            <h2 className="front-door-heading" tabIndex={-1}>
              Email address
            </h2>
            {step === "confirm" ? (
              <>
                <p className="login-subtitle">
                  Confirm it's you to add an email address.
                </p>
                <ConfirmButton />
              </>
            ) : (
              <>
                <p className="login-subtitle">
                  The admins of {server} require an email address on member
                  accounts. Add one to carry on.
                </p>
                <EmailAddressForm
                  onSent={(next) => void sent(next)}
                  onClose={
                    email?.pendingAddress ? () => setEditing(false) : undefined
                  }
                  onNeedsConfirm={() => setNeedsConfirm(true)}
                />
              </>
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

// To the existing confirm page, which comes back to the step.
function ConfirmButton() {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="primary"
      onClick={() => void navigate({ to: "/confirm", search: { next: "/" } })}
    >
      Confirm it's you
    </button>
  );
}
