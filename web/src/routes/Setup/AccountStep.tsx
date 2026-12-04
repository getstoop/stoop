import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { authClient } from "../../api/clients";
import { passwordMismatch } from "../../api/confirmPassword";
import { Field } from "../../components/Field";
import { LoginProviders } from "../../components/LoginProviders";
import { PasswordInput } from "../../components/PasswordInput";
import { useFieldErrors } from "../../hooks/useFieldErrors";
import { WizardActions } from "./WizardActions";

// Step 1: the first account, which operates the server.
export function AccountStep({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // One Show/Hide reveals the password and its confirmation together.
  const [passwordShown, setPasswordShown] = useState(false);
  const form = useFieldErrors(["username", "password", "confirm"]);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    form.begin();
    let refused = false;
    if (!username.trim()) {
      form.set("username", "Pick a username.");
      refused = true;
    }
    if (!password) {
      form.set("password", "Pick a password.");
      refused = true;
    } else if (password.length < 8) {
      form.set("password", "At least 8 characters.");
      refused = true;
    }
    const mismatch = passwordMismatch(password, confirm);
    if (mismatch) {
      form.set("confirm", mismatch);
      refused = true;
    }
    if (refused) return;
    setBusy(true);
    try {
      await authClient.register({ username, password });
      await authClient.login({ username, password });
      queryClient.clear();
      onDone();
    } catch (err) {
      form.fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="setup-step"
      ref={form.formRef}
      onSubmit={submit}
      noValidate
    >
      <h2 className="front-door-heading">Your account</h2>
      <p className="hint">
        This account runs the server. Pick a username you'll keep.
      </p>
      <LoginProviders redirect="/setup" />
      <Field label="Username" error={form.errors.username}>
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          required
        />
      </Field>
      <Field label="Password" error={form.errors.password}>
        <PasswordInput
          shown={passwordShown}
          onToggle={() => setPasswordShown((shown) => !shown)}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          minLength={8}
          required
        />
      </Field>
      <Field label="Confirm password" error={form.errors.confirm}>
        <input
          type={passwordShown ? "text" : "password"}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          required
        />
      </Field>
      {form.formError && (
        <p className="error front-door-error" role="alert">
          {form.formError}
        </p>
      )}
      <WizardActions label="Create admin account" busy={busy} />
    </form>
  );
}
