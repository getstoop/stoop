import { useNavigate } from "@tanstack/react-router";
import { useRecentSignIn } from "../api/recentSignIn";

// Heads a settings tab while the session is too old for some of the
// changes on it (useRecentSignIn): one way through, instead of a password
// field on every form, and before anything is typed rather than after a
// refused save. What waits for it is greyed below it (.needs-confirm, or
// a disabled control); `next` brings the person back to this tab.
export function ConfirmBanner({
  title,
  body,
  next,
}: {
  title: string;
  body: string;
  next: string;
}) {
  const recent = useRecentSignIn();
  const navigate = useNavigate();
  if (recent !== false) return null;
  // A section of its own, so it sits between rules like the rest.
  return (
    <div className="card confirm-card">
      <div className="callout confirm-banner" role="status">
        <p>
          <strong>{title}</strong> {body}
        </p>
        <button
          type="button"
          className="primary"
          onClick={() => void navigate({ to: "/confirm", search: { next } })}
        >
          Confirm it's you
        </button>
      </div>
    </div>
  );
}
