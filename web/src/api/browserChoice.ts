// "Don't ask me again for 30 days" on the shared-link gate
// (components/LinkHandoff.tsx): someone who would rather stay in the
// browser says so once, and for 30 days a shared link opens here with no
// gate and no attempt at the app. It is a choice about this browser, so it
// is kept in localStorage, which is already per server (each server is
// its own origin). What is stored is the moment it runs out.
// docs/architecture/desktop.md → Deep links.

export const BROWSER_CHOICE_STORAGE_KEY = "stoop.linkGate.browserUntil";

export const BROWSER_CHOICE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

// Storage can be unavailable (a locked-down browser, private mode). Then
// nothing was remembered and the gate asks, as it always did.
export function browserChosen(now = Date.now()): boolean {
  try {
    const until = Number(localStorage.getItem(BROWSER_CHOICE_STORAGE_KEY));
    return until > now;
  } catch {
    return false;
  }
}

export function rememberBrowserChoice(now = Date.now()): void {
  try {
    localStorage.setItem(
      BROWSER_CHOICE_STORAGE_KEY,
      String(now + BROWSER_CHOICE_DAYS * DAY_MS),
    );
  } catch {
    // Nothing to do: the gate asks again next time.
  }
}
