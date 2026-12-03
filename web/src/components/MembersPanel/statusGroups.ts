// What only the members panel decides; who is in which group and what
// each member is called are core/members, shared with the mobile app.

// Offline members fold away by default once a space is big enough that
// the list is mostly people who are not here.
export const COLLAPSE_OFFLINE_ABOVE = 20;

// "5/48 online" at rest, counting people; "3 of 48 match" while
// searching, counting everyone.
export function headingText(
  total: number,
  onlineCount: number,
  shownCount: number,
  searching: boolean,
): string {
  if (searching) return `${shownCount} of ${total} match`;
  return `${onlineCount}/${total} online`;
}
