import { StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// A section's heading on the Activity tab: the word, and on a section
// of new cards their count.
export default function SectionHead({ title, count }: { title: string; count?: number }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.head}>
      <Text style={styles.title} accessibilityRole="header">
        {title}
        {count !== undefined && <Text style={styles.count}> {count}</Text>}
      </Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    head: {
      paddingTop: 14,
      paddingBottom: 6,
      paddingHorizontal: 8,
    },
    title: {
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "700",
      letterSpacing: 0.88,
      textTransform: "uppercase",
    },
    count: {
      color: theme.text,
      fontVariant: ["tabular-nums"],
    },
  });
}
