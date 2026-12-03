import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// A part of a profile, ruled off from what is over it, under its heading.
export default function ProfileSection({ heading, children }: { heading: string; children: ReactNode }) {
  const styles = makeStyles(useTheme());
  return (
    <View style={styles.section}>
      <Text style={styles.heading} accessibilityRole="header">
        {heading}
      </Text>
      {children}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    section: {
      gap: 8,
      paddingTop: 16,
      borderTopWidth: 1,
      borderTopColor: theme.border,
    },
    heading: {
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
  });
}
