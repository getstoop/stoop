import { useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate, useSearch } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { authClient } from "../api/clients";
import { passwordMismatch } from "../api/confirmPassword";
import { errorText, isSignedOut } from "../api/errors";
import { parseInviteCode } from "../api/invites";
import { loginErrorText } from "../api/loginErrors";
import {
  forgotLinkShown,
  passwordFormShown,
  resetOffered,
} from "../api/passwordReset";
import { useInstanceStatus, useInvitePreview, useMe } from "../api/queries";
import { safeRedirect } from "../api/safeRedirect";
import { Field } from "../components/Field";
import { LoginProviders } from "../components/LoginProviders";
import { ServerIcon } from "../components/ServerIcon";
import { SpaceIcon } from "../components/SpaceIcon";
import { roleLabel } from "../core/permissions";
import type { InvitePreview } from "../gen/stoop/chat/v1/invite_pb";
import {
  PasswordSignIn,
  RegistrationPolicy,
} from "../gen/stoop/instance/v1/instance_pb";
import { useFieldErrors } from "../hooks/useFieldErrors";

// Set once a login succeeds in this browser, so the next invite landing
// here leads with "log in" instead of "create an account". Client-side
// only; it says nothing about which account.
const HAS_ACCOUNT_KEY = "stoop.hasAccount";
const hasLoggedInHere = () => {
  try {
    return localStorage.getItem(HAS_ACCOUNT_KEY) === "1";
  } catch {
    return false;
  }
};

export function LoginPage() {
  const {
    redirect,
    error: errorCode,
    password: forcePassword,
  } = useSearch({ from: "/login" });
  // Arriving via an invite link: a returning member of another space is
  // as likely as a newcomer, so the landing offers both paths explicitly
  // and defaults from what this browser has done before.
  const invited = redirect?.startsWith("/join/") ?? false;
  // The code from the link, if any; otherwise typed by the user.
  const linkCode = invited && redirect ? parseInviteCode(redirect) : "";
  // The server's own account of the space behind the code. The landing
  // shows this rather than the ?space= hint in the link, which is
  // whatever the sender chose to put there.
  const { data: preview, error: inviteError } = useInvitePreview(
    linkCode || undefined,
  );
  const [typedCode, setTypedCode] = useState("");
  const inviteCode = linkCode || typedCode;
  const [mode, setMode] = useState<"login" | "register">(
    invited && !hasLoggedInHere() ? "register" : "login",
  );
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  // Typed only when creating an account; never sent.
  const [confirm, setConfirm] = useState("");
  // A provider sign-in that failed lands back here with ?error=<code>.
  const [providerError, setProviderError] = useState<string | null>(
    errorCode ? loginErrorText(errorCode) : null,
  );
  // Wrong credentials name no field, on purpose: saying which was wrong
  // tells a stranger which accounts exist.
  const form = useFieldErrors([
    "username",
    "password",
    "confirm",
    "inviteCode",
  ]);
  const error = form.formError ?? providerError;
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: status, isLoading: statusLoading } = useInstanceStatus();
  const { data: me, error: meError } = useMe();

  // A fresh instance has no one to log in as: walk the visitor through
  // first-run setup instead.
  if (statusLoading) {
    return <div className="login-page muted">Loading…</div>;
  }
  if (status?.needsSetup) {
    return <Navigate to="/setup" replace />;
  }
  // Already signed in: nothing to do here. A revoked session keeps its
  // cached user beside the signed-out error, and the app sends that tab
  // here, so the error has to win or the two bounce for ever.
  if (me && !isSignedOut(meError)) {
    return <Navigate to={redirect ?? "/"} replace />;
  }
  const policy = status?.registrationPolicy ?? RegistrationPolicy.INVITE;
  const passwordSignIn = status?.passwordSignIn ?? PasswordSignIn.EVERYONE;
  const providers = status?.loginProviders ?? [];
  const showPasswordForm = passwordFormShown(
    passwordSignIn,
    forcePassword === "1",
    providers.length,
  );
  const canRegister =
    policy !== RegistrationPolicy.CLOSED &&
    passwordSignIn === PasswordSignIn.EVERYONE;
  const codeRequired = policy === RegistrationPolicy.INVITE;
  // A closed server can only be logged in to; never strand an invitee on
  // a create-account form with no way out.
  const effectiveMode = canRegister ? mode : "login";
  const showForgotLink = forgotLinkShown(
    resetOffered(status?.passwordResetAvailable ?? false, passwordSignIn),
    showPasswordForm,
    effectiveMode,
  );

  // The second password and whatever the last submit said belong to the
  // form being left.
  const switchMode = (next: "login" | "register") => {
    if (next === mode) return;
    setMode(next);
    setConfirm("");
    form.begin();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setProviderError(null);
    form.begin();
    if (effectiveMode === "register") {
      const mismatch = passwordMismatch(password, confirm);
      if (mismatch) {
        form.set("confirm", mismatch);
        return;
      }
    }
    setBusy(true);
    try {
      let joinedSpaceId = "";
      if (effectiveMode === "register") {
        const res = await authClient.register({
          username,
          password,
          inviteCode: inviteCode.trim(),
        });
        joinedSpaceId = res.joinedSpaceId;
      }
      await authClient.login({ username, password });
      try {
        localStorage.setItem(HAS_ACCOUNT_KEY, "1");
      } catch {
        // Storage unavailable: the next landing just defaults to "new".
      }
      queryClient.clear();
      if (joinedSpaceId) {
        // Registration already redeemed the invite: go straight in.
        await navigate({
          to: "/s/$spaceId",
          params: { spaceId: joinedSpaceId },
        });
        return;
      }
      // Re-check at the point of use so a bad value can never bounce us
      // back onto the login form.
      await navigate({ to: safeRedirect(redirect) ?? "/" });
    } catch (err) {
      form.fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" ref={form.formRef} onSubmit={submit}>
        <div className="login-server">
          {status && (
            <ServerIcon
              name={status.instanceName}
              fileId={status.instanceIconFileId}
            />
          )}
          <h1>{status?.instanceName || "Stoop"}</h1>
        </div>
        {status?.instanceDescription && (
          <p className="login-description">{status.instanceDescription}</p>
        )}
        {/* The card names the space, so the line above it only has to
            say what kind of thing this is; the next step goes under the
            card, where the buttons that take it are. */}
        <p className="login-subtitle">
          {invited && !inviteError
            ? "You've been invited to a space on someone's stoop."
            : mode === "login"
              ? "Welcome back."
              : "Pull up a seat."}
        </p>
        {invited &&
          (inviteError ? (
            <p className="error" role="alert">
              {errorText(inviteError)}
            </p>
          ) : (
            preview && <InviteHero preview={preview} code={linkCode} />
          ))}
        {invited && !inviteError && (
          <p className="login-subtitle invite-next">
            {effectiveMode === "register"
              ? "Create an account to join."
              : "Log in to join."}
          </p>
        )}
        <LoginProviders
          redirect={safeRedirect(redirect)}
          invite={invited ? inviteCode : undefined}
          divider={showPasswordForm}
        />
        {!showPasswordForm && (
          <>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {passwordSignIn === PasswordSignIn.ADMINS && (
              <Link
                className="link"
                to="/login"
                search={{ redirect, password: "1" }}
              >
                Server admin? Sign in with a password
              </Link>
            )}
          </>
        )}
        {showPasswordForm && invited && (
          <fieldset className="invite-choice" aria-label="New or returning?">
            {canRegister && (
              <button
                type="button"
                data-mode="register"
                className={effectiveMode === "register" ? "active" : ""}
                aria-pressed={effectiveMode === "register"}
                onClick={() => switchMode("register")}
              >
                <strong>I'm new here</strong>
                <span>Create an account</span>
              </button>
            )}
            <button
              type="button"
              data-mode="login"
              className={effectiveMode === "login" ? "active" : ""}
              aria-pressed={effectiveMode === "login"}
              onClick={() => switchMode("login")}
            >
              <strong>I already have an account</strong>
              <span>Log in with it</span>
            </button>
          </fieldset>
        )}
        {showPasswordForm && (
          <>
            <Field label="Username" error={form.errors.username}>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </Field>
            <Field
              label="Password"
              error={form.errors.password}
              counter={
                showForgotLink && (
                  <Link className="link" to="/forgot-password">
                    Forgot password?
                  </Link>
                )
              }
            >
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={
                  effectiveMode === "login"
                    ? "current-password"
                    : "new-password"
                }
                required
              />
            </Field>
            {effectiveMode === "register" && (
              <Field label="Confirm password" error={form.errors.confirm}>
                <input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </Field>
            )}
            {effectiveMode === "register" && (codeRequired || invited) && (
              <Field label="Invite code" error={form.errors.inviteCode}>
                <input
                  value={inviteCode}
                  onChange={(e) => setTypedCode(e.target.value)}
                  readOnly={linkCode !== ""}
                  placeholder="From the person who invited you"
                  required={codeRequired}
                  autoComplete="off"
                />
              </Field>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="primary" disabled={busy}>
              {effectiveMode === "login"
                ? invited
                  ? "Log in & join"
                  : "Log in"
                : invited
                  ? "Create account & join"
                  : "Create account"}
            </button>
            {invited ? (
              !canRegister && (
                <p className="muted small">
                  This server isn't accepting new accounts; log in with the one
                  you have.
                </p>
              )
            ) : canRegister ? (
              <button
                type="button"
                className="link"
                onClick={() =>
                  switchMode(mode === "login" ? "register" : "login")
                }
              >
                {mode === "login"
                  ? "New here? Create an account"
                  : "Already have an account? Log in"}
              </button>
            ) : (
              <p className="muted small">
                This server isn't accepting new accounts.
              </p>
            )}
          </>
        )}
      </form>
    </div>
  );
}

// What the code is an invitation to, from the server rather than the
// link: the space's face, its size, and the role redeeming it grants
// (member, unless an older invite still grants admin).
function InviteHero({
  preview,
  code,
}: {
  preview: InvitePreview;
  code: string;
}) {
  return (
    <div className="invite-hero">
      <header className="invite-hero-head">
        <span className="space-pill static" aria-hidden="true">
          <SpaceIcon
            name={preview.spaceName}
            fileId={preview.spaceIconFileId}
            inviteCode={code}
          />
        </span>
        <div>
          <strong>{preview.spaceName}</strong>
          <p className="muted small">
            {preview.memberCount} member{preview.memberCount === 1 ? "" : "s"} ·
            you'll join as {roleLabel(preview.role)}
          </p>
        </div>
      </header>
      {preview.spaceDescription && (
        <p className="muted small">{preview.spaceDescription}</p>
      )}
    </div>
  );
}
