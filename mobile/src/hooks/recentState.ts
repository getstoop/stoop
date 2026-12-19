import { recentSignIn } from "@stoop/core/recentSignIn";
import type { RecentWindow } from "../api/sessions";

// useRecentSignIn's answer: "asking" until the server answers, "unknown"
// when it can't be had, and otherwise whether the window is open.
export type RecentSignIn = "asking" | "recent" | "old" | "unknown";

// From what the server said (undefined while asked, null when not had),
// the hook's timer mark (`closedFor`) and this phone's clock
// (`phoneNow`), moved onto the server's by the window's offset.
export function recentState(
  held: RecentWindow | null | undefined,
  closedFor: number | null,
  phoneNow: number,
): RecentSignIn {
  if (held === undefined) return "asking";
  if (held === null) return "unknown";
  return recentSignIn(true, held.until, closedFor, phoneNow + held.offset) ? "recent" : "old";
}
