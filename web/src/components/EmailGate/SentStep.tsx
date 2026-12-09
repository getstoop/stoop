import { Code, ConnectError } from "@connectrpc/connect";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { authClient } from "../../api/clients";
import { errorText } from "../../api/errors";

// The link is out: open it, send it again, or start over with another
// address.
export function SentStep({
  address,
  server,
  onDifferent,
}: {
  address: string;
  server: string;
  onDifferent: () => void;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // One at a time: a second Resend would revoke the first link.
  const resend = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      await authClient.resendEmailConfirmation({});
      setNote("Sent.");
    } catch (err) {
      setError(errorText(err));
      // Refused because the state moved elsewhere: show what is there now.
      if (err instanceof ConnectError && err.code === Code.FailedPrecondition) {
        await queryClient.invalidateQueries({ queryKey: ["me"] });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h2 className="front-door-heading" tabIndex={-1}>
        Check your email
      </h2>
      <p className="login-subtitle">
        Open the link sent to <strong>{address}</strong> to carry on to {server}
        .
      </p>
      {error && (
        <p className="error front-door-error" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className="primary"
        onClick={resend}
        // Not disabled while sending: a disabled button drops focus to the
        // page, and the note below would be heard from nowhere. resend
        // ignores a second press.
        aria-busy={busy}
      >
        {busy ? "Sending…" : "Resend"}
      </button>
      {/* Always rendered, so a screen reader hears the note arrive. */}
      <p className="muted small email-gate-note" role="status">
        {note}
      </p>
      <button
        type="button"
        className="link front-door-aside-link"
        onClick={onDifferent}
        disabled={busy}
      >
        Use a different address
      </button>
    </>
  );
}
