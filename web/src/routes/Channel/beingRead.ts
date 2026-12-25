// Whether the page's channel is being read: its timeline is drawn (a voice
// room's only while its chat shows), no side panel covers it (on a narrow
// screen the panel is over the whole page) and no followed link's jump is
// still out. Until that lands or fails (MessageList's onJumped), the rows
// drawn may be a window an open thread kept, not the one the reader asked
// for.
export function isBeingRead(page: {
  known: boolean;
  stage: boolean;
  chatShown: boolean;
  covered: boolean;
  jumpTarget: string | undefined;
}): boolean {
  return (
    page.known &&
    (!page.stage || page.chatShown) &&
    !page.covered &&
    !page.jumpTarget
  );
}
