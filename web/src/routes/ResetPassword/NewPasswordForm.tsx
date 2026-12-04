import { type FormEvent, useState } from "react";
import { authClient } from "../../api/clients";
import { fieldError } from "../../api/errors";
import { confirmPasswordError, isSpentLink } from "../../api/passwordReset";
import { Field } from "../../components/Field";
import { PasswordInput } from "../../components/PasswordInput";
import { useFieldErrors } from "../../hooks/useFieldErrors";

// The new password, typed twice; a mismatch is caught before anything is
// sent. Sessions are signed out either way; tokens only when ticked.
export function NewPasswordForm({
  token,
  username,
  onDone,
  onSpent,
}: {
  token: string;
  username: string;
  onDone: () => void;
  // The link was used up or expired after the page opened.
  onSpent: () => void;
}) {
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // One Show/Hide reveals the password and its confirmation together.
  const [shown, setShown] = useState(false);
  const [revokeTokens, setRevokeTokens] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["newPassword", "confirm"]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    form.begin();
    const mismatch = confirmPasswordError(newPassword, confirm);
    if (mismatch) {
      form.set("confirm", mismatch);
      return;
    }
    setBusy(true);
    try {
      await authClient.completePasswordReset({
        token,
        newPassword,
        revokePersonalTokens: revokeTokens,
      });
      onDone();
    } catch (err) {
      setBusy(false);
      if (isSpentLink(err) && !fieldError(err)) {
        onSpent();
        return;
      }
      form.fail(err);
    }
  };

  return (
    <form
      className="front-door-form"
      ref={form.formRef}
      onSubmit={submit}
      noValidate
    >
      <h2 className="front-door-heading">Choose a new password</h2>
      <p className="password-reset-text">For @{username}.</p>
      <Field
        label="New password"
        hint="At least 8 characters."
        error={form.errors.newPassword}
      >
        <PasswordInput
          shown={shown}
          onToggle={() => setShown((was) => !was)}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          autoComplete="new-password"
        />
      </Field>
      <Field label="Confirm new password" error={form.errors.confirm}>
        <input
          type={shown ? "text" : "password"}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
        />
      </Field>
      <label className="toggle-row password-reset-revoke">
        <input
          type="checkbox"
          checked={revokeTokens}
          onChange={(e) => setRevokeTokens(e.target.checked)}
        />
        <span>
          Also revoke my access tokens
          <br />
          <span className="muted">
            Scripts and bots using them stop working.
          </span>
        </span>
      </label>
      <p className="hint">
        Every device signed in to this account will be signed out.
      </p>
      {form.formError && (
        <p className="error front-door-error" role="alert">
          {form.formError}
        </p>
      )}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Saving…" : "Set new password"}
      </button>
    </form>
  );
}
