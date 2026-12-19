import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { authClient } from "../api/clients";
import { deleteAllDrafts } from "../api/drafts";
import { useBots, useMe, useMyPermissions } from "../api/queries";
import { Permission } from "../gen/stoop/access/v1/access_pb";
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
  // A server admin's bots stop for good with the account: listed first.
  const { data: me } = useMe();
  const { data: permissions } = useMyPermissions();
  const managesBots = !!permissions?.includes(
    Permission.INSTANCE_INTEGRATIONS_MANAGE,
  );
  const { data: bots, isPending: botsPending } = useBots(open && managesBots);
  // A server admin can't delete before the list is in (or has failed),
  // so the warning can't be skipped by a fast click.
  const waitingForBots =
    permissions === undefined || (managesBots && botsPending);
  const mine = (bots ?? []).filter(
    (b) => me && b.creator?.id === me.id && !b.deactivatedAt,
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (waitingForBots) return;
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
        "(deleted)" mark. Your profile, avatar, bio, pronouns and notes to self
        go, every device is logged out, and your tokens stop working. Spaces you
        own pass to their longest-serving admin. Your username stays held unless
        an admin frees it.{" "}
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
          {mine.length > 0 && (
            <div className="callout warn bots-going">
              <p>
                These bots will deactivate when your account is no longer
                active:
              </p>
              <ul>
                {mine.map((b) => (
                  <li key={b.id}>
                    {b.displayName || b.username}{" "}
                    <span className="muted">@{b.username}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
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
              disabled={busy || blocked || waitingForBots}
            >
              {busy ? "Deleting…" : "Delete my account"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}
