import type { MenuItem } from "../../components/DotsMenu";

// What a ⋮ menu item that starts a change needing a recent sign-in
// carries while this session's is too old (useRecentSignIn false):
// greyed, saying why, so the change waits for the tab's banner instead of
// being refused once it is under way. Nothing while the answer is still
// loading or the sign-in is recent.
export function confirmFirst(
  recent: boolean | undefined,
): Pick<MenuItem, "disabled" | "hint"> {
  return recent === false ? { disabled: true, hint: "Confirm first" } : {};
}
