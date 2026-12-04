import type { LoginMode } from "./heading";

// The invite landing's two paths: a newcomer and a member of another
// space are equally likely, so both are offered side by side.
export function InviteChoice({
  mode,
  canRegister,
  onChoose,
}: {
  mode: LoginMode;
  canRegister: boolean;
  onChoose: (mode: LoginMode) => void;
}) {
  return (
    <fieldset className="invite-choice" aria-label="New or returning?">
      {canRegister && (
        <button
          type="button"
          data-mode="register"
          className={mode === "register" ? "active" : ""}
          aria-pressed={mode === "register"}
          onClick={() => onChoose("register")}
        >
          <strong>I'm new here</strong>
          <span>Create an account</span>
        </button>
      )}
      <button
        type="button"
        data-mode="login"
        className={mode === "login" ? "active" : ""}
        aria-pressed={mode === "login"}
        onClick={() => onChoose("login")}
      >
        <strong>I already have an account</strong>
        <span>Log in with it</span>
      </button>
    </fieldset>
  );
}
