// After "Set new password": every device was signed out, this one too.
export function PasswordChanged({
  username,
  onSignIn,
}: {
  username: string | undefined;
  onSignIn: () => void;
}) {
  return (
    <div className="front-door-form">
      <h2 className="front-door-heading">Password changed.</h2>
      <p className="password-reset-lead">
        The password for @{username} was changed.
      </p>
      <p className="password-reset-text">
        Every device was signed out. Sign in with your new password.
      </p>
      <button type="button" className="primary" onClick={onSignIn}>
        Sign in
      </button>
    </div>
  );
}
