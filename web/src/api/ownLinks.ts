// A link to a page on this server, clicked inside the desktop app.
//
// Links in messages, bios and previews open a new tab, which the shell
// hands to the system browser. For a link to this same server that is a
// trip out of the app and back, so inside the shell the click moves the
// app there instead (hooks/useOwnLinks.ts). A link to another server the
// app holds is the shell's to route.
// docs/architecture/desktop.md → External links.

// What the server answers that is not a page of this app: files, sign-in
// legs, webhooks and its own endpoints. The shell keeps the same list
// (the desktop repository's src/main/deeplink.ts).
const NOT_PAGES =
  /^\/(auth|files|hooks|livekit|healthz|ready|ws|metrics|version)(\/|$)/;

// The path a link leads to when it is a page on this server, reached by
// any of the given origins (serverOrigins); null for anything else.
export function ownPagePath(href: string, origins: string[]): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (!origins.includes(url.origin)) return null;
  // "//host" would be read as another origin by whatever resolves it.
  if (url.pathname.startsWith("//")) return null;
  if (NOT_PAGES.test(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}
