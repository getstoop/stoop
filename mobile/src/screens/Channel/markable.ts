// What a screen's read pass would mark, and so how far its place's
// notifications clear (notifications/clear.ts readOfPlace): one id for
// both, so a notification goes exactly when its message is read. The
// newest row drawn (core/unreads newestToRead for a channel, the newest reply
// for a thread) once the rows are drawn, and only while the list follows
// its newest end (`following`, core/unreads isFollowing): scrolled up
// (Channel/newestEdge.ts), or short of the newest end (opened by a jump,
// newer rows unloaded), nothing is marked, so nothing clears. "" for
// nothing.
export function markable(newestId: string, drawn: boolean, following: boolean): string {
  return drawn && following ? newestId : "";
}

// How far from its newest edge an upside-down list still counts as at
// it: the list follows a row arriving from this near
// (maintainVisibleContentPosition's autoscrollToTopThreshold), the jump
// back shows from further, and only this near is anything read.
export const AT_LATEST = 80;

// Whether a list scrolled this far (its contentOffset.y) is at its
// newest edge.
export const atNewestEdge = (offset: number): boolean => offset <= AT_LATEST;
