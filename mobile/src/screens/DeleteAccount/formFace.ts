import type { RecentSignIn } from "../../hooks/recentState";

// What the Delete account form (DeleteAccountForm) shows under its
// paragraph, and which button. A sign-in too old for the server is said
// from the start, with Sign in again in the Delete button's place, so
// nobody starts what the server would refuse; the server's own refusal
// after a press (the window closed meanwhile) says the same. A session
// found ended says so instead.

// What is said under the paragraph after a press.
export type Line = { kind: "confirm" } | { kind: "ended" } | { kind: "error"; text: string };

export type Face = {
  line: Line | null;
  // Sign in again in the Delete button's place.
  signInFirst: boolean;
  // The Delete button waits: a delete is out, the bots that go with the
  // account are still asked, or so is how recent the sign-in is.
  waiting: boolean;
};

export function formFace(line: Line | null, recent: RecentSignIn, busy: boolean, botsAsked: boolean): Face {
  // A window that closes while the delete is out waits for its answer.
  const shown = recent === "old" && !busy && line?.kind !== "ended" ? { kind: "confirm" as const } : line;
  return {
    line: shown,
    signInFirst: shown?.kind === "confirm" || shown?.kind === "ended",
    waiting: busy || botsAsked || recent === "asking",
  };
}
