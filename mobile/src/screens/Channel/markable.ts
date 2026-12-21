// What a screen's read pass would mark, and so how far its place's
// notifications clear (notifications/clear.ts readOfPlace): one id for
// both, so a notification goes exactly when its message is read. The
// newest row drawn (core/unreads newestToRead for a channel, the newest reply
// for a thread) once the rows are drawn, and only while the view reaches
// its newest end: short of it (opened by a jump, scrolled up with newer
// rows unloaded) nothing is marked, so nothing clears. "" for nothing.
export function markable(newestId: string, drawn: boolean, hasNewer: boolean): string {
  return drawn && !hasNewer ? newestId : "";
}
