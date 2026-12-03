import { StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// A group's heading on the Members screen: its label and count, in the
// small capitals of a section's title.
export default function GroupHeading({ title }: { title: string }) {
  const styles = makeStyles(useTheme());
  return (
    <Text style={styles.heading} accessibilityRole="header">
      {title}
    </Text>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    heading: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 6,
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
  });
}
