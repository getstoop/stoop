import { markdown, type Theme, tokens } from "../../theme";

// The box a link's card is drawn in, a page's (Card) or a message's
// (LinkedMessages): the message's surface behind the accent bar.
export const cardShell = (theme: Theme) => ({
  paddingVertical: markdown.previewPadY,
  paddingHorizontal: markdown.previewPadX,
  borderLeftWidth: markdown.previewBarWidth,
  borderLeftColor: theme[markdown.previewBarColor],
  borderRadius: tokens.radius,
  backgroundColor: theme[markdown.previewBg],
});
