import { type MouseEvent, useState } from "react";
import { beginDesktopAuth } from "../api/desktopAuth";
import { isDesktop } from "../api/platform";
import { useLoadedInstanceStatus } from "../api/queries";

// "Continue with X" buttons on the login and setup cards. Plain anchors:
// the flow is server-side redirects (COOP forbids popup flows), and the
// session comes back as a cookie so the SPA has nothing to store.
//
// In the desktop shell the same buttons open the system browser instead
// and wait for the stoop://auth hand-back (api/desktopAuth.ts): providers
// refuse to sign anyone in inside an embedded view.
export function LoginProviders({
  redirect,
  invite,
  divider = true,
  reauth = false,
  only,
}: {
  redirect?: string;
  invite?: string;
  // The "or" line below the buttons; off when there's no form under it.
  divider?: boolean;
  // "Confirm it's you" rather than a sign-in: the round trip replaces
  // this session and comes back to redirect.
  reauth?: boolean;
  // The provider ids to offer, when not every configured one.
  only?: string[];
}) {
  const { data: status } = useLoadedInstanceStatus();
  const [error, setError] = useState<string | null>(null);
  const providers = (status?.loginProviders ?? []).filter(
    (p) => !only || only.includes(p.id),
  );
  if (providers.length === 0) return null;

  // window.open, not this view: setWindowOpenHandler in the shell sends
  // it to the system browser.
  const openInBrowser = async (
    id: string,
    href: string,
    e: MouseEvent<HTMLAnchorElement>,
  ) => {
    if (!isDesktop()) return;
    e.preventDefault();
    setError(null);
    try {
      window.open(
        await beginDesktopAuth(id, href, { reauth, next: redirect }),
        "_blank",
        "noopener",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <>
      <div className="login-providers">
        {providers.map((p) => {
          const href = startURL(p.id, { redirect, invite, reauth });
          return (
            <a
              key={p.id}
              className="provider-button"
              data-provider={p.id}
              href={href}
              onClick={(e) => void openInBrowser(p.id, href, e)}
            >
              <ProviderIcon icon={p.icon} />
              {p.displayName}
            </a>
          );
        })}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {divider && (
        <div className="login-divider" aria-hidden="true">
          <span>or</span>
        </div>
      )}
    </>
  );
}

export function startURL(
  id: string,
  opts: {
    redirect?: string;
    invite?: string;
    link?: boolean;
    reauth?: boolean;
  } = {},
): string {
  const params = new URLSearchParams();
  if (opts.redirect) params.set("redirect", opts.redirect);
  if (opts.invite) params.set("invite", opts.invite);
  if (opts.link) params.set("link", "1");
  if (opts.reauth) params.set("reauth", "1");
  const qs = params.toString();
  return `/auth/oidc/${encodeURIComponent(id)}/start${qs ? `?${qs}` : ""}`;
}

// A provider's label is the button's entire text ("Continue with Google").
// Elsewhere — the linked-accounts list, notices — the short name reads
// better, so strip the usual verb phrase.
export function providerShortName(label: string): string {
  return label.replace(/^(continue|sign in|log in|login)\s+with\s+/i, "");
}

// The fixed icon set the admin picks from ("none" draws nothing). Inline
// SVG: the CSP allows no external images.
export function ProviderIcon({ icon }: { icon: string }) {
  switch (icon) {
    case "none":
      return null;
    case "google":
      return (
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path
            fill="#4285f4"
            d="M23.5 12.3c0-.9-.1-1.5-.2-2.2H12v4.4h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.6 2.8c2.2-2 3.8-5 3.8-8.8z"
          />
          <path
            fill="#34a853"
            d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.6-2.8c-1 .7-2.4 1.2-4.3 1.2-3.1 0-5.8-2-6.8-4.9l-3.9 3C3.2 21.4 7.3 24 12 24z"
          />
          <path
            fill="#fbbc05"
            d="M5.2 14.6c-.2-.7-.4-1.5-.4-2.6s.2-1.9.4-2.6l-3.9-3C.5 8.3 0 10.1 0 12s.5 3.7 1.3 5.3l3.9-2.7z"
          />
          <path
            fill="#ea4335"
            d="M12 4.6c2.2 0 3.7.9 4.5 1.7l3.3-3.2C17.9 1.2 15.2 0 12 0 7.3 0 3.2 2.6 1.3 6.4l3.9 3c1-2.8 3.7-4.8 6.8-4.8z"
          />
        </svg>
      );
    case "microsoft":
      return (
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <rect fill="#f25022" x="1" y="1" width="10" height="10" />
          <rect fill="#7fba00" x="13" y="1" width="10" height="10" />
          <rect fill="#00a4ef" x="1" y="13" width="10" height="10" />
          <rect fill="#ffb900" x="13" y="13" width="10" height="10" />
        </svg>
      );
    default:
      return (
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="7.5" cy="15.5" r="4.5" />
          <path d="m11 12 8.5-8.5M16 7l3 3" />
        </svg>
      );
  }
}
