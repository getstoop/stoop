export const PASSWORDS_DONT_MATCH = "The passwords don't match.";

// A new account's password is typed twice; checked on submit, before
// anything is sent.
export function passwordMismatch(
  password: string,
  confirm: string,
): string | null {
  return password === confirm ? null : PASSWORDS_DONT_MATCH;
}
