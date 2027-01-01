import { Pressable, StyleSheet } from "react-native";
import { markdown, tokens, useTheme } from "../../theme";
import { CloseIcon } from "../Icons";

// Web's .icon-button: its 18 icon in 4 of padding.
const ICON = 18;
const PAD = 4;

// How far into a card's words the × reaches from the right.
export const DISMISS_REACH = ICON + 2 * PAD + markdown.previewDismissInset - markdown.previewPadX;

// The × over a link card's corner, for whoever may take the card off.
export default function DismissButton({ onPress, onLongPress }: { onPress: () => void; onLongPress?: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Remove preview"
      onPress={onPress}
      onLongPress={onLongPress}
      hitSlop={8}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: theme[markdown.previewDismissBg] },
        pressed && styles.down,
      ]}
    >
      <CloseIcon color={theme.textMuted} size={ICON} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    position: "absolute",
    top: markdown.previewDismissInset,
    right: markdown.previewDismissInset,
    padding: PAD,
    borderRadius: tokens.radius,
  },
  // As the card takes a press.
  down: {
    opacity: 0.85,
  },
});
