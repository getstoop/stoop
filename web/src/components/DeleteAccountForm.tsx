import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { authClient } from "../api/clients";
import { deleteAllDrafts } from "../api/drafts";
import { useFieldErrors } from "../hooks/useFieldErrors";

// Deleting your own account: what stays and what goes, then a second
// click. "Delete" sets an expectation the messages do not meet: they stay,
// under the name. On the account page (DeleteAccountSection) and at the
// email step (EmailGate). `blocked` holds it while the sign-in is too old;
// `onKeep` opens it at the second click and "Keep my account" calls it.
// Place it inside a `.delete-account` container.
export function DeleteAccountForm({
  blocked = false,
  onKeep,
}: {
  blocked?: boolean;
  onKeep?: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(!!onKeep);
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors([]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    form.begin();
    try {
      await authClient.deleteAccount({});
      // The session on this device ends with the account: its drafts go.
      deleteAllDrafts();
      queryClient.clear();
      navigate({ to: "/login" });
    } catch (err) {
      form.fail(err);
      setBusy(false);
    }
  };

  const keep = () => {
    form.begin();
    if (onKeep) onKeep();
    else setOpen(false);
  };

  return (
    <>
      <p className="hint">
        Your messages stay where they were, under your username with a
        "(deleted)" mark. Your profile, avatar, bio and pronouns go, every
        device is logged out, and your tokens stop working. Spaces you own pass
        to their longest-serving admin. The username stays yours: nobody can
        register it.{" "}
        <span className="warning">
          This can't be undone, not even by an admin.
        </span>
      </p>
      {!open ? (
        <button
          type="button"
          className="primary danger"
          onClick={() => setOpen(true)}
          disabled={blocked}
        >
          Delete my account…
        </button>
      ) : (
        <form ref={form.formRef} onSubmit={submit}>
          {form.formError && (
            <p className="error" role="alert">
              {form.formError}
            </p>
          )}
          <div className="form-actions">
            <button
              type="button"
              className="chip"
              onClick={keep}
              disabled={busy}
            >
              Keep my account
            </button>
            <button
              type="submit"
              className="primary danger"
              disabled={busy || blocked}
            >
              {busy ? "Deleting…" : "Delete my account"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}
