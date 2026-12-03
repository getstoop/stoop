import { StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../theme";

// Web's badge: a pill in the soft accent, its words in small capitals.
export default function Badge({ words }: { words: string }) {
  const styles = makeStyles(useTheme());
  return (
    <View style={styles.badge}>
      <Text style={styles.words}>{words}</Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    badge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.accentSoft,
    },
    words: {
      color: theme.text,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
  });
}
