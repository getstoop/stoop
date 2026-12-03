import type { HeaderMute } from "./headerActions";

// The rules of a header's title menu (TitleMenu): where its card stands
// closed and open, and what it says.

// The header's row (ScreenHeader): its surfaces' height, the room at
// its sides and between its surfaces.
export const BAR = 44;
export const SIDE = 16;
export const GAP = 8;

// The room at the open card's sides.
export const MENU_SIDE = 8;

export type TitleMenuFrame = {
  // The pill's place in the header's row, from the screen's edges.
  closedLeft: number;
  closedRight: number;
  closedWidth: number;
  // The open card's.
  openLeft: number;
  openRight: number;
  openWidth: number;
};

// Closed, the card is the title's pill: after the back button, and
// before the capsule of `actions` buttons where there is one. Open, it
// runs to the screen's edges, over both.
export function titleMenuFrame(screenWidth: number, actions: number): TitleMenuFrame {
  const closedLeft = SIDE + BAR + GAP;
  const closedRight = SIDE + (actions > 0 ? actions * BAR + GAP : 0);
  return {
    closedLeft,
    closedRight,
    closedWidth: Math.max(0, screenWidth - closedLeft - closedRight),
    openLeft: MENU_SIDE,
    openRight: MENU_SIDE,
    openWidth: Math.max(0, screenWidth - 2 * MENU_SIDE),
  };
}

// What a screen reader is told a press on the title does. `name` is the
// menu's, "channel menu".
export function titleMenuHint(name: string, open: boolean): string {
  return `${open ? "Closes" : "Opens"} the ${name}`;
}

// The card's X.
export function titleMenuCloseLabel(name: string): string {
  return `Close ${name}`;
}

// The words on the menu's mute button: what a press would do, or, held
// muted by its space, that it is muted (the bell's label says why).
export function muteWords(mute: Pick<HeaderMute, "muted" | "held">): string {
  if (mute.held) return "Muted";
  return mute.muted ? "Unmute" : "Mute";
}

// The Pinned messages row read aloud: with how many, once the list has
// answered.
export function pinnedRowLabel(count: number | undefined): string {
  return count === undefined ? "Pinned messages" : `Pinned messages, ${count}`;
}

// The Members row read aloud, with how many the title says there are.
export function membersRowLabel(count: number): string {
  return `Members, ${count}`;
}
