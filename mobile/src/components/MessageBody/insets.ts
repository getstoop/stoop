// How much narrower than the window a message's words are, in each place
// that draws a message. Where our native view draws them (NativeParagraph, on
// iOS and Android) the words are measured before they are laid
// out (NativeParagraph), at the window's width less this, so a row renders at
// its height the first time; a wrong inset still lays out right, a frame
// later and with a jump, once onLayout reports the real width.
//
// A new place that draws MessageBody (search, pins, a wider sheet) adds
// its entry here and passes its name as `place`.
export const BODY_INSETS = {
  // MessageRow in a channel or a thread: the row's 8 margin and 8 padding
  // on each side, then the 36 avatar and its 10 gap (or a continued row's
  // indent of the same width).
  row: 2 * (8 + 8) + 36 + 10,
  // MessageRow as the message menu's card: the menu's 16 padding and the
  // card's 12 on each side, then the avatar and its gap.
  menuCard: 2 * (16 + 12) + 36 + 10,
  // A search result (screens/Search/ResultRow): laid out as a channel's
  // row, the same margin, padding, avatar and gap.
  search: 2 * (8 + 8) + 36 + 10,
  // A pinned message (screens/Pins/PinRow): the same again.
  pins: 2 * (8 + 8) + 36 + 10,
  // A reported message's copy (screens/Reports/ReportCopy): the list's
  // 12 padding, the card's 1 border and 12 padding, and the copy's own 1
  // border and 12 padding, on each side.
  reports: 2 * (12 + 1 + 12 + 1 + 12),
} as const;

export type BodyPlace = keyof typeof BODY_INSETS;

// The width a paragraph is measured at before layout: the window's less
// the place's inset and the room its block takes beside it (blocks.ts
// QUOTE_INDENT, rowIndent).
export const paragraphWidth = (windowWidth: number, place: BodyPlace, indent: number) =>
  windowWidth - BODY_INSETS[place] - indent;
