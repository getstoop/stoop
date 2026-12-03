export type LoginMode = "login" | "register";

// The panel's heading. On an invite landing it names the next step; an
// invite the server refused is no landing, so the page reads as a plain
// sign-in.
export function loginHeading(
  mode: LoginMode,
  invited: boolean,
  inviteFailed: boolean,
): string {
  if (invited && !inviteFailed) {
    return mode === "register"
      ? "Create an account to join."
      : "Log in to join.";
  }
  return mode === "login" ? "Welcome back." : "Pull up a seat.";
}

// The invite code field asks for a code only when the link brought none:
// a link's code is sent on register without being shown.
export function inviteCodeFieldShown({
  mode,
  codeRequired,
  invited,
  linkCode,
}: {
  mode: LoginMode;
  codeRequired: boolean;
  invited: boolean;
  linkCode: string;
}): boolean {
  return mode === "register" && (codeRequired || invited) && linkCode === "";
}
