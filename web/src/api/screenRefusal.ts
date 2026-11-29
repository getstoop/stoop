// Why getDisplayMedia rejected, as far as the browser lets it be told.
// A dismissed picker and a system that forbids the capture are both a
// NotAllowedError; only the message tells them apart, and only in some
// browsers. Chrome says "Permission denied" for a dismissal and
// "Permission denied by system" when the operating system has not
// granted it screen recording, which it finds out after a source is
// picked. Anything that cannot be told apart counts as a dismissal,
// which is silent.
export type ScreenRefusal = "dismissed" | "system" | "other";

export function screenRefusal(err: unknown): ScreenRefusal {
  if (!(err instanceof Error) || err.name !== "NotAllowedError") return "other";
  return /\bsystem\b/i.test(err.message) ? "system" : "dismissed";
}
