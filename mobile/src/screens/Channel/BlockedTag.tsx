import { StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// After the time on a row by someone the reader blocked, once they
// opened it (BlockedMessage): says why the row is marked, as web's tag
// does. Hide message, in the row's menu, puts the placeholder back.
export default function BlockedTag() {
  const styles = makeStyles(useTheme());
  return <Text style={styles.tag}>Blocked</Text>;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    tag: {
      flexShrink: 0,
      paddingHorizontal: 4,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
      borderRadius: tokens.radiusSm,
      overflow: "hidden",
      color: theme.textMuted,
      fontSize: tokens.textXs,
    },
  });
}
