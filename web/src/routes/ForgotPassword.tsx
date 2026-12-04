import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { authClient } from "../api/clients";
import { errorText, fieldError } from "../api/errors";
import { emailAddressError, resetOffered } from "../api/passwordReset";
import { useInstanceStatus } from "../api/queries";
import { Field } from "../components/Field";
import { FrontDoor } from "../components/FrontDoor";
import { PasswordSignIn } from "../gen/stoop/instance/v1/instance_pb";
import { useFieldErrors } from "../hooks/useFieldErrors";

// Asks for a reset link by email. The reply is the same whether or not an
// account has the address, so the page says the same either way.
export function ForgotPasswordPage() {
  const { data: status, isLoading, error: statusError } = useInstanceStatus();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A refusal about no field (a rate limit, email off): the form's line,
  // where a one-field form would otherwise put it under the field.
  const [refusal, setRefusal] = useState<string | null>(null);
  const form = useFieldErrors(["email"]);
  const instanceName = status?.instanceName || "Stoop";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    form.begin();
    setRefusal(null);
    const shapeError = emailAddressError(email);
    if (shapeError) {
      form.set("email", shapeError);
      return;
    }
    setBusy(true);
    try {
      await authClient.requestPasswordReset({ email: email.trim() });
      setSentTo(email.trim());
    } catch (err) {
      if (fieldError(err)) form.fail(err);
      else setRefusal(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  // Inside the frame like every other state, so its nameplate (which
  // reads the status too) stays mounted from loading to a failed read;
  // remounting it would refetch, and a failure would loop back here.
  if (isLoading) {
    return (
      <FrontDoor>
        <p className="front-door-form muted">Loading…</p>
      </FrontDoor>
    );
  }

  if (sentTo !== null) {
    return (
      <FrontDoor>
        <div className="front-door-form">
          <h2 className="front-door-heading">Check your email.</h2>
          <p className="password-reset-text">
            If an account on {instanceName} has the address {sentTo}, we've sent
            it a link. It works for an hour.
          </p>
          <p className="hint">
            No email? Check spam, or ask an admin of {instanceName} to reset
            your password.
          </p>
          <BackToSignIn />
        </div>
      </FrontDoor>
    );
  }

  // Only when there is nothing to show: a failed re-read keeps the form.
  if (statusError && !status) {
    return (
      <FrontDoor>
        <div className="front-door-form">
          <h2 className="front-door-heading">Forgot your password?</h2>
          <p className="error front-door-error" role="alert">
            {errorText(statusError)}
          </p>
          <BackToSignIn />
        </div>
      </FrontDoor>
    );
  }

  if (
    !resetOffered(
      status?.passwordResetAvailable ?? false,
      status?.passwordSignIn ?? PasswordSignIn.EVERYONE,
    )
  ) {
    return (
      <FrontDoor>
        <div className="front-door-form">
          <h2 className="front-door-heading">Forgot your password?</h2>
          <p className="password-reset-text">
            This server can't send password reset links. Ask an admin of{" "}
            {instanceName} to reset your password.
          </p>
          <BackToSignIn />
        </div>
      </FrontDoor>
    );
  }

  return (
    <FrontDoor>
      <form
        className="front-door-form"
        ref={form.formRef}
        onSubmit={submit}
        noValidate
      >
        <h2 className="front-door-heading">Forgot your password?</h2>
        <p className="password-reset-text">
          Enter your account's email address and we'll send you a link to set a
          new one.
        </p>
        <Field label="Email address" error={form.errors.email}>
          <input
            type="text"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
        </Field>
        {(refusal ?? form.formError) && (
          <p className="error front-door-error" role="alert">
            {refusal ?? form.formError}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Sending…" : "Send reset link"}
        </button>
        <BackToSignIn />
      </form>
    </FrontDoor>
  );
}

// The way out of every state of this page.
function BackToSignIn() {
  return (
    <Link className="link front-door-aside-link" to="/login">
      Back to sign in
    </Link>
  );
}
