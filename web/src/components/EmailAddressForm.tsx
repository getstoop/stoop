import { Code, ConnectError } from "@connectrpc/connect";
import { type FormEvent, useState } from "react";
import { needsConfirming } from "../api/askToConfirm";
import { authClient, confirmInPlace } from "../api/clients";
import type { MyEmail } from "../gen/stoop/auth/v1/auth_pb";
import { useFieldErrors } from "../hooks/useFieldErrors";
import { Field } from "./Field";

// Add or change an email address: the new address, on the account page's
// Email card and at the email step (EmailGate). A recent sign-in confirms it's the
// person: on the account page ConfirmBanner offers one and `blocked` holds
// the form until then; the email step passes `onNeedsConfirm` and offers
// it itself when the server asks. noValidate so a refusal lands under its
// field, not in a browser bubble. Cancel shows only with `onClose`.
export function EmailAddressForm({
  blocked = false,
  onSent,
  onClose,
  onNeedsConfirm,
}: {
  blocked?: boolean;
  onSent: (email: MyEmail | undefined) => void;
  onClose?: () => void;
  onNeedsConfirm?: () => void;
}) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["address"]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    form.begin();
    setBusy(true);
    try {
      const reply = await authClient.requestEmailChange(
        { address },
        onNeedsConfirm ? { contextValues: confirmInPlace() } : undefined,
      );
      onSent(reply.email);
    } catch (err) {
      setBusy(false);
      if (onNeedsConfirm && needsConfirming(err)) {
        onNeedsConfirm();
        return;
      }
      // The limit on confirmation emails is not about the address.
      if (err instanceof ConnectError && err.code === Code.ResourceExhausted) {
        form.failForm(err);
        return;
      }
      form.fail(err);
    }
  };

  return (
    <form ref={form.formRef} onSubmit={submit} noValidate>
      <Field label="Email address" error={form.errors.address}>
        <input
          type="text"
          inputMode="email"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          autoComplete="email"
        />
      </Field>
      {form.formError && (
        <p className="error" role="alert">
          {form.formError}
        </p>
      )}
      <div className="setting-actions">
        <button type="submit" className="primary" disabled={busy || blocked}>
          {busy ? "Sending…" : "Send link"}
        </button>
        {onClose && (
          <button
            type="button"
            className="chip"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
