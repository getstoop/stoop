// The web build this page was built as (vite.config.ts): "" from the dev
// server, and absent in unit tests.
const OWN_BUILD = import.meta.env.STOOP_WEB_BUILD ?? "";

// Whether the server, by the web build its Ready names, has a newer page
// than this one: the server was upgraded while the page stayed open. Either
// side without an id (the dev server, a binary built without the web app)
// is never out of date.
export function isPageOutdated(serverBuild: string, own = OWN_BUILD): boolean {
  return own !== "" && serverBuild !== "" && serverBuild !== own;
}

// A reload the refresh notice started, remembered across it for one load,
// so the shared-link gate (components/LinkGate.tsx) stands aside: the page
// is coming back to where it was, not arriving at a link someone shared.
const REFRESHING = "stoop.refreshing";

// Read once, as this page loads, and spent at once.
export const refreshedByNotice = (() => {
  try {
    const was = sessionStorage.getItem(REFRESHING) !== null;
    sessionStorage.removeItem(REFRESHING);
    return was;
  } catch {
    return false;
  }
})();

// The mark is written only once the page is really going (pagehide), so
// a reload that is called off (a screen recording's "Leave site?") leaves
// nothing behind for a later load to find.
export function refreshPage() {
  addEventListener(
    "pagehide",
    () => {
      try {
        sessionStorage.setItem(REFRESHING, "1");
      } catch {
        // Storage refused: the gate asks, as on any fresh load.
      }
    },
    { once: true },
  );
  location.reload();
}
