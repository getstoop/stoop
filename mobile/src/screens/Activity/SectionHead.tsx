import { Pressable, StyleSheet, Text, View } from "react-native";
import { MailIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// A section's heading on the Activity tab: the word, and on a section of
// For you that holds something new, an envelope at its end that reads
// that section (onRead, named readLabel to a screen reader).
export default function SectionHead({
  title,
  onRead,
  readLabel,
}: {
  title: string;
  onRead?: () => void;
  readLabel?: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.head}>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      {onRead && (
        // The envelope is drawn small; the press is 44pt square.
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={readLabel}
          onPress={onRead}
          hitSlop={8}
          style={({ pressed }) => [styles.read, pressed && styles.pressed]}
        >
          <MailIcon color={theme.textMuted} size={18} />
        </Pressable>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    head: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 34,
      paddingTop: 8,
      paddingHorizontal: 8,
    },
    title: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "700",
      letterSpacing: 0.88,
      textTransform: "uppercase",
    },
    read: {
      width: 28,
      height: 28,
      borderRadius: tokens.radiusMd,
      alignItems: "center",
      justifyContent: "center",
    },
    pressed: {
      backgroundColor: theme.hover,
    },
  });
}
